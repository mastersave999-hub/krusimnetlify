// ====================================================================
// KruSim - Google Apps Script (Optimized & Bug-Fixed Version)
// ====================================================================
// วิธีอัปเดต (ใช้ URL เดิมได้ทันที ไม่ต้องแก้เว็บ):
//   1. เปิด Google Sheets ของครูซิ้ม -> Extensions > Apps Script
//   2. ลบโค้ดเดิมทั้งหมด แล้ววางโค้ดนี้แทน จากนั้นกด Save (Ctrl+S)
//   3. กด Deploy > Manage deployments (จัดการการทำให้ใช้งานได้)
//   4. กดรูปดินสอ (Edit) ที่ Deployment เดิม -> Version เลือก "New version"
//   5. กด Deploy (URL เดิมจะอัปเดตเป็นโค้ดใหม่ทันที)
//
// สิ่งที่ปรับปรุง:
//   - ใช้ LockService เฉพาะคำสั่งเขียนข้อมูล (คำสั่งอ่านรันพร้อมกันได้ ไม่ค้าง)
//   - handleAdminUpdateMoney อ่าน/เขียนแบบ Batch (บวกเงินทั้งห้องเสร็จใน ~1 วินาที)
//   - handleDrawLotto เขียนสถานะแบบ Batch และรองรับการตรวจรายห้อง
//   - handleBuyLotto บันทึก room และ ticketNumber เป็นข้อความ (@) ไม่เพี้ยนเป็นวันที่/ไม่ตัดเลข 0
//   - handleGetMyTransactions กรอง transfer_out/transfer_in ไม่ให้ขึ้นซ้ำสองฝั่ง
//   - ป้องกันค่า NaN / ทศนิยม / โอนต่ำกว่า 2 บาท เขียนทับยอดเงินในชีต
// ====================================================================

var WRITE_ACTIONS = {
  setPin: true,
  transfer: true,
  redeemPoints: true,
  buyLotto: true,
  updateSettings: true,
  adminUpdateMoney: true,
  drawLotto: true,
};

// ==================== INITIALIZATION ====================

function doGet(e) {
  return ContentService.createTextOutput(
    JSON.stringify({ service: 'KruSim API', status: 'ok', version: '2.0' })
  ).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (parseErr) {
    return jsonResponse(false, null, 'Invalid JSON payload');
  }

  var action = body && body.action;
  if (!action) {
    return jsonResponse(false, null, 'Missing action');
  }

  var needsLock = Boolean(WRITE_ACTIONS[action]);
  var lock = null;
  if (needsLock) {
    lock = LockService.getScriptLock();
    try {
      lock.waitLock(25000); // Wait up to 25 seconds for write lock
    } catch (err) {
      return jsonResponse(false, null, 'ระบบกำลังประมวลผล กรุณาลองใหม่อีกครั้ง');
    }
  }

  try {
    var result;

    if (needsLock) {
      ensureSystemTabs();
    }

    switch (action) {
      case 'getRooms':
        result = handleGetRooms();
        break;
      case 'getStudents':
        result = handleGetStudents(body.room);
        break;
      case 'getStudent':
        result = handleGetStudent(body.room, body.no);
        break;
      case 'setPin':
        result = handleSetPin(body.room, body.no, body.pin);
        break;
      case 'verifyPin':
        result = handleVerifyPin(body.room, body.no, body.pin);
        break;
      case 'transfer':
        result = handleTransfer(body.fromRoom, body.fromNo, body.toRoom, body.toNo, body.amount);
        break;
      case 'redeemPoints':
        result = handleRedeemPoints(body.room, body.no, body.points);
        break;
      case 'buyLotto':
        result = handleBuyLotto(body.room, body.no, body.ticketNumber);
        break;
      case 'getMyLotteries':
        result = handleGetMyLotteries(body.room, body.no);
        break;
      case 'getMyTransactions':
        result = handleGetMyTransactions(body.room, body.no);
        break;
      case 'getSettings':
        result = handleGetSettings();
        break;
      case 'updateSettings':
        result = handleUpdateSettings(body.updates);
        break;
      case 'adminUpdateMoney':
        result = handleAdminUpdateMoney(body.room, body.studentNos, body.amount, body.note);
        break;
      case 'getAllPendingLotteries':
        result = handleGetAllPendingLotteries(body.room);
        break;
      case 'drawLotto':
        result = handleDrawLotto(body.drawResult, body.room);
        break;
      default:
        return jsonResponse(false, null, 'Unknown action: ' + action);
    }

    return jsonResponse(true, result);
  } catch (err) {
    return jsonResponse(false, null, err.toString());
  } finally {
    if (lock) {
      lock.releaseLock();
    }
  }
}

function jsonResponse(success, data, error) {
  var obj = { success: success };
  if (data !== null && data !== undefined) obj.data = data;
  if (error) obj.error = error;
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ==================== SYSTEM TABS INITIALIZATION ====================

function ensureSystemTabs() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  // System_Lotteries
  if (!ss.getSheetByName('System_Lotteries')) {
    var lottoSheet = ss.insertSheet('System_Lotteries');
    lottoSheet.appendRow(['round_date', 'room', 'no', 'name', 'ticket_number', 'status', 'prize_won']);
    lottoSheet.getRange('1:1').setFontWeight('bold');
  }

  // System_Transactions
  if (!ss.getSheetByName('System_Transactions')) {
    var txSheet = ss.insertSheet('System_Transactions');
    txSheet.appendRow(['timestamp', 'type', 'from_room_no', 'to_room_no', 'amount', 'net_received', 'note']);
    txSheet.getRange('1:1').setFontWeight('bold');
  }

  // System_Settings
  if (!ss.getSheetByName('System_Settings')) {
    var settingsSheet = ss.insertSheet('System_Settings');
    settingsSheet.appendRow(['key', 'value']);
    settingsSheet.appendRow(['admin_password', '1234']);
    settingsSheet.appendRow(['prize_1st', '100000']);
    settingsSheet.appendRow(['prize_front3', '20000']);
    settingsSheet.appendRow(['prize_back2', '10000']);
    settingsSheet.getRange('1:1').setFontWeight('bold');
  }
}

// ==================== HELPER FUNCTIONS ====================

function normalizeRoomName(name) {
  if (!name) return '';
  return String(name).replace(/[\/\\]/g, '-').replace(/\s+/g, '').trim().toLowerCase();
}

function normalizeRoomValue(val) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Asia/Bangkok', 'd/M');
  }
  var s = String(val).trim();
  if (!s) return '';
  if (/^\d+\/\d+$/.test(s)) return s;
  // Handle ISO or Date stringified values if any
  var parsed = new Date(s);
  if (!isNaN(parsed.getTime()) && /GMT|UTC|\d{4}-\d{2}-\d{2}/.test(s)) {
    return Utilities.formatDate(parsed, 'Asia/Bangkok', 'd/M');
  }
  return s;
}

function normalizeTicketValue(val) {
  var digits = String(val === null || val === undefined ? '' : val).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length < 6) {
    while (digits.length < 6) digits = '0' + digits;
  }
  return digits.slice(-6);
}

function normalizeTimestampValue(val) {
  if (val instanceof Date) {
    return val.toISOString();
  }
  return String(val === null || val === undefined ? '' : val);
}

function toSafeNumber(val) {
  if (val === '' || val === null || val === undefined) return 0;
  if (typeof val === 'number') return isFinite(val) ? val : 0;
  var cleaned = String(val).replace(/,/g, '').trim();
  if (!cleaned) return 0;
  var n = Number(cleaned);
  return isFinite(n) ? n : 0;
}

function getClassroomSheet(room) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var roomStr = normalizeRoomValue(room);

  // 1. Direct match
  var sheet = ss.getSheetByName(roomStr);
  if (sheet) return sheet;

  // 2. Simple slash-to-dash or dash-to-slash
  var dashVariant = roomStr.replace(/[\/\\]/g, '-');
  sheet = ss.getSheetByName(dashVariant);
  if (sheet) return sheet;

  var slashVariant = roomStr.replace(/-/g, '/');
  sheet = ss.getSheetByName(slashVariant);
  if (sheet) return sheet;

  // 3. Flexible lookup by comparing normalized names
  var targetNorm = normalizeRoomName(roomStr);
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var sName = sheets[i].getName();
    if (sName.indexOf('System_') === 0) continue;
    if (normalizeRoomName(sName) === targetNorm) {
      return sheets[i];
    }
  }

  // 4. Numeric fallback (e.g. "6/1" matches "ม.6/1" or "ม.6-1")
  var targetDigits = targetNorm.replace(/[^0-9]/g, '');
  for (var j = 0; j < sheets.length; j++) {
    var sheetCandidate = sheets[j];
    var candidateName = sheetCandidate.getName();
    if (candidateName.indexOf('System_') === 0) continue;
    var candidateNorm = normalizeRoomName(candidateName);
    if (targetDigits && candidateNorm.replace(/[^0-9]/g, '') === targetDigits) {
      return sheetCandidate;
    }
  }

  throw new Error('ไม่พบห้อง: ' + room);
}

function isPinEmpty(pinVal) {
  if (pinVal === null || pinVal === undefined) return true;
  var str = String(pinVal).trim();
  return str === '' || str === 'null' || str === 'undefined';
}

function findStudentRow(sheet, no) {
  var targetNo = Number(no);
  if (!isFinite(targetNo)) return -1;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  // Read only Column B (No) instead of the entire sheet
  var nos = sheet.getRange(2, 2, lastRow - 1, 1).getValues();
  for (var i = 0; i < nos.length; i++) {
    if (nos[i][0] !== '' && nos[i][0] !== null && Number(nos[i][0]) === targetNo) {
      return i + 2; // 1-based row number
    }
  }
  return -1;
}

function findScoreHeaderIndices(headers) {
  var totalIdx = 9; // Default Col J
  var gradeIdx = 10; // Default Col K
  if (!headers || !headers.length) {
    return { totalIdx: totalIdx, gradeIdx: gradeIdx };
  }
  var foundTotal = -1;
  var foundGrade = -1;
  for (var i = 3; i < headers.length; i++) {
    var h = String(headers[i] === null || headers[i] === undefined ? '' : headers[i])
      .trim()
      .toLowerCase();
    if (h === '100') foundTotal = i;
    if (h === 'grade') foundGrade = i;
  }
  return {
    totalIdx: foundTotal >= 0 ? foundTotal : totalIdx,
    gradeIdx: foundGrade >= 0 ? foundGrade : gradeIdx,
  };
}

function parseStudentFromRow(rowData, headerIndices) {
  var tIdx = headerIndices ? headerIndices.totalIdx : 9;
  var gIdx = headerIndices ? headerIndices.gradeIdx : 10;
  var rawTotal = rowData[tIdx];
  var rawGrade = rowData[gIdx];
  return {
    money: toSafeNumber(rowData[0]),
    no: Number(rowData[1]),
    name: String(rowData[2] === null || rowData[2] === undefined ? '' : rowData[2]),
    scores: {
      midCollect30: rowData[3] === '' || rowData[3] === undefined ? '' : rowData[3],
      midExam20: rowData[4] === '' || rowData[4] === undefined ? '' : rowData[4],
      midTotal50: rowData[5] === '' || rowData[5] === undefined ? '' : rowData[5],
      finalCollect30: rowData[6] === '' || rowData[6] === undefined ? '' : rowData[6],
      finalExam20: rowData[7] === '' || rowData[7] === undefined ? '' : rowData[7],
      finalTotal50: rowData[8] === '' || rowData[8] === undefined ? '' : rowData[8],
      total100: rawTotal === '' || rawTotal === null || rawTotal === undefined ? '' : rawTotal,
      grade: rawGrade === '' || rawGrade === null || rawGrade === undefined ? '' : String(rawGrade),
    },
    pin: isPinEmpty(rowData[11]) ? '' : String(rowData[11]).trim(),
    redeemedPoints: toSafeNumber(rowData[12]),
  };
}

function appendTransactionsBatch(rows) {
  if (!rows || rows.length === 0) return;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var txSheet = ss.getSheetByName('System_Transactions');
  if (!txSheet) {
    ensureSystemTabs();
    txSheet = ss.getSheetByName('System_Transactions');
  }
  var startRow = txSheet.getLastRow() + 1;
  var range = txSheet.getRange(startRow, 1, rows.length, 7);
  // Keep timestamp, from_room_no, to_room_no, note as plain text
  txSheet.getRange(startRow, 1, rows.length, 4).setNumberFormat('@');
  txSheet.getRange(startRow, 7, rows.length, 1).setNumberFormat('@');
  range.setValues(rows);
}

function logTransaction(type, fromRoomNo, toRoomNo, amount, netReceived, note) {
  appendTransactionsBatch([
    [
      new Date().toISOString(),
      type,
      String(fromRoomNo),
      String(toRoomNo),
      amount,
      netReceived,
      String(note || ''),
    ],
  ]);
}

// ==================== HANDLER FUNCTIONS ====================

function handleGetRooms() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  var rooms = [];
  for (var i = 0; i < sheets.length; i++) {
    var name = sheets[i].getName();
    if (name.indexOf('System_') !== 0) {
      rooms.push(name);
    }
  }
  return rooms;
}

function handleGetStudents(room) {
  var sheet = getClassroomSheet(room);
  var data = sheet.getDataRange().getValues();
  if (data.length < 2) return [];
  var headerIndices = findScoreHeaderIndices(data[0]);
  var students = [];
  for (var i = 1; i < data.length; i++) {
    if (data[i][1] === '' || data[i][1] === null) continue;
    students.push(parseStudentFromRow(data[i], headerIndices));
  }
  return students;
}

function handleGetStudent(room, no) {
  var sheet = getClassroomSheet(room);
  var rowNum = findStudentRow(sheet, no);
  if (rowNum === -1) return null;
  var numCols = Math.max(13, sheet.getLastColumn());
  var headers = sheet.getRange(1, 1, 1, numCols).getValues()[0];
  var rowData = sheet.getRange(rowNum, 1, 1, numCols).getValues()[0];
  return parseStudentFromRow(rowData, findScoreHeaderIndices(headers));
}

function handleSetPin(room, no, pin) {
  var pinStr = String(pin === null || pin === undefined ? '' : pin).trim();
  if (!pinStr) throw new Error('รหัส PIN ไม่ถูกต้อง');

  var sheet = getClassroomSheet(room);
  var rowNum = findStudentRow(sheet, no);
  if (rowNum === -1) throw new Error('ไม่พบเลขที่ ' + no + ' ในห้อง ' + room);

  var currentPin = sheet.getRange(rowNum, 12).getValue(); // Col L
  if (!isPinEmpty(currentPin)) {
    throw new Error('รหัส PIN ถูกตั้งไว้แล้ว');
  }

  var cell = sheet.getRange(rowNum, 12);
  cell.setNumberFormat('@');
  cell.setValue(pinStr);
  return true;
}

function handleVerifyPin(room, no, pin) {
  var sheet = getClassroomSheet(room);
  var rowNum = findStudentRow(sheet, no);
  if (rowNum === -1) throw new Error('ไม่พบเลขที่ ' + no + ' ในห้อง ' + room);

  var currentPin = sheet.getRange(rowNum, 12).getValue(); // Col L
  if (isPinEmpty(currentPin)) return false;
  return String(currentPin).trim() === String(pin === null || pin === undefined ? '' : pin).trim();
}

function handleTransfer(fromRoom, fromNo, toRoom, toNo, amount) {
  var fRoom = normalizeRoomValue(fromRoom);
  var tRoom = normalizeRoomValue(toRoom);
  var fNo = Number(fromNo);
  var tNo = Number(toNo);

  if (fRoom === tRoom && fNo === tNo) {
    return { success: false, error: 'ไม่สามารถโอนให้ตัวเองได้' };
  }

  amount = Number(amount);
  if (!isFinite(amount) || Math.floor(amount) !== amount || amount < 2) {
    return { success: false, error: 'จำนวนเงินโอนขั้นต่ำ 2 บาท' };
  }

  var fromSheet = getClassroomSheet(fRoom);
  var fromRow = findStudentRow(fromSheet, fNo);
  if (fromRow === -1) return { success: false, error: 'ไม่พบผู้โอน' };

  var toSheet = getClassroomSheet(tRoom);
  var toRow = findStudentRow(toSheet, tNo);
  if (toRow === -1) return { success: false, error: 'ไม่พบผู้รับ' };

  var fromVals = fromSheet.getRange(fromRow, 1, 1, 3).getValues()[0];
  var senderMoney = toSafeNumber(fromVals[0]);
  var senderName = String(fromVals[2] || '');
  if (senderMoney < amount) return { success: false, error: 'ยอดเงินไม่เพียงพอ' };

  var toVals = toSheet.getRange(toRow, 1, 1, 3).getValues()[0];
  var receiverMoney = toSafeNumber(toVals[0]);
  var receiverName = String(toVals[2] || '');

  // Calculate tax: 50% goes to KruSim treasury
  var netReceived = Math.floor(amount * 0.5);

  // Update balances (Col A = column 1)
  fromSheet.getRange(fromRow, 1).setValue(senderMoney - amount);
  toSheet.getRange(toRow, 1).setValue(receiverMoney + netReceived);

  // Log both rows in 1 batch write
  var nowIso = new Date().toISOString();
  appendTransactionsBatch([
    [nowIso, 'transfer_out', fRoom + '#' + fNo, tRoom + '#' + tNo, amount, 0, 'โอนเงินให้ ' + receiverName],
    [nowIso, 'transfer_in', fRoom + '#' + fNo, tRoom + '#' + tNo, 0, netReceived, 'ได้รับเงินจาก ' + senderName],
  ]);

  return { success: true };
}

function handleRedeemPoints(room, no, points) {
  points = Number(points);
  if (!isFinite(points) || Math.floor(points) !== points || points <= 0) {
    return { success: false, error: 'จำนวนคะแนนไม่ถูกต้อง' };
  }

  var roomStr = normalizeRoomValue(room);
  var noNum = Number(no);
  var cost = points * 10000;
  var sheet = getClassroomSheet(roomStr);
  var rowNum = findStudentRow(sheet, noNum);
  if (rowNum === -1) return { success: false, error: 'ไม่พบนักเรียน' };

  var money = toSafeNumber(sheet.getRange(rowNum, 1).getValue());
  if (money < cost) return { success: false, error: 'ยอดเงินไม่เพียงพอ' };

  var currentRedeemed = toSafeNumber(sheet.getRange(rowNum, 13).getValue()); // Col M

  sheet.getRange(rowNum, 1).setValue(money - cost); // Col A
  sheet.getRange(rowNum, 13).setValue(currentRedeemed + points); // Col M

  logTransaction('redeem_points', roomStr + '#' + noNum, '', cost, 0, 'แลก ' + points + ' คะแนน');

  return { success: true };
}

function handleBuyLotto(room, no, ticketNumber) {
  var roomStr = normalizeRoomValue(room);
  var noNum = Number(no);
  var ticketStr = String(ticketNumber === null || ticketNumber === undefined ? '' : ticketNumber).replace(/\D/g, '');
  if (ticketStr.length !== 6) {
    return { success: false, error: 'กรุณากรอกเลขสลาก 6 หลัก' };
  }

  var sheet = getClassroomSheet(roomStr);
  var rowNum = findStudentRow(sheet, noNum);
  if (rowNum === -1) return { success: false, error: 'ไม่พบนักเรียน' };

  var rowVals = sheet.getRange(rowNum, 1, 1, 3).getValues()[0];
  var money = toSafeNumber(rowVals[0]);
  var name = String(rowVals[2] || '');
  if (money < 5000) return { success: false, error: 'ยอดเงินไม่เพียงพอ (ใบละ 5,000 บาท)' };

  // Deduct money
  sheet.getRange(rowNum, 1).setValue(money - 5000);

  // Add to System_Lotteries with explicit plain-text formatting so "6/2" never turns into a Date and "041252" keeps leading zeros
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var lottoSheet = ss.getSheetByName('System_Lotteries');
  var now = new Date();
  var roundDate = Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM') + '-01';
  var nextRow = lottoSheet.getLastRow() + 1;

  lottoSheet.getRange(nextRow, 1, 1, 2).setNumberFormat('@'); // round_date, room
  lottoSheet.getRange(nextRow, 5, 1, 2).setNumberFormat('@'); // ticket_number, status
  lottoSheet.getRange(nextRow, 1, 1, 7).setValues([
    [roundDate, roomStr, noNum, name, ticketStr, 'pending', 0],
  ]);

  logTransaction('buy_lotto', roomStr + '#' + noNum, '', 5000, 0, 'ซื้อสลากเลข ' + ticketStr);

  return { success: true };
}

function handleGetMyLotteries(room, no) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var lottoSheet = ss.getSheetByName('System_Lotteries');
  if (!lottoSheet) return [];

  var targetRoom = normalizeRoomValue(room);
  var targetNo = Number(no);
  var data = lottoSheet.getDataRange().getValues();
  var result = [];

  for (var i = 1; i < data.length; i++) {
    var rowRoom = normalizeRoomValue(data[i][1]);
    var rowNo = Number(data[i][2]);
    if (rowRoom === targetRoom && rowNo === targetNo) {
      var roundDateStr =
        data[i][0] instanceof Date
          ? Utilities.formatDate(data[i][0], 'Asia/Bangkok', 'yyyy-MM-dd')
          : String(data[i][0] || '');
      result.push({
        roundDate: roundDateStr,
        room: rowRoom,
        no: rowNo,
        name: String(data[i][3] || ''),
        ticketNumber: normalizeTicketValue(data[i][4]),
        status: String(data[i][5] || 'pending').trim().toLowerCase(),
        prizeWon: Number(data[i][6]) || 0,
      });
    }
  }
  return result;
}

function handleGetMyTransactions(room, no) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var txSheet = ss.getSheetByName('System_Transactions');
  if (!txSheet) return [];

  var data = txSheet.getDataRange().getValues();
  var key = normalizeRoomValue(room) + '#' + Number(no);
  var result = [];

  for (var i = 1; i < data.length; i++) {
    var type = String(data[i][1] || '').trim();
    var fromKey = String(data[i][2] || '').trim();
    var toKey = String(data[i][3] || '').trim();

    var belongsToMe = false;
    if (type === 'transfer_out') {
      belongsToMe = fromKey === key;
    } else if (type === 'transfer_in') {
      belongsToMe = toKey === key;
    } else {
      belongsToMe = fromKey === key || toKey === key;
    }

    if (belongsToMe) {
      result.push({
        timestamp: normalizeTimestampValue(data[i][0]),
        type: type,
        fromRoomNo: fromKey,
        toRoomNo: toKey,
        amount: Number(data[i][4]) || 0,
        netReceived: Number(data[i][5]) || 0,
        note: String(data[i][6] || ''),
      });
    }
  }

  // Sort by timestamp descending and limit to 50
  result.sort(function(a, b) {
    return b.timestamp.localeCompare(a.timestamp);
  });
  return result.slice(0, 50);
}

function handleGetSettings() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settingsSheet = ss.getSheetByName('System_Settings');
  if (!settingsSheet) return {};
  var data = settingsSheet.getDataRange().getValues();
  var settings = {};
  for (var i = 1; i < data.length; i++) {
    var key = String(data[i][0] || '').trim();
    if (!key) continue;
    settings[key] = data[i][1];
  }
  return settings;
}

function handleUpdateSettings(updates) {
  if (!updates || typeof updates !== 'object') return true;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settingsSheet = ss.getSheetByName('System_Settings');
  var data = settingsSheet.getDataRange().getValues();

  var keyToRow = {};
  for (var i = 1; i < data.length; i++) {
    var existingKey = String(data[i][0] || '').trim();
    if (existingKey && !keyToRow[existingKey]) {
      keyToRow[existingKey] = i + 1;
    }
  }

  var newRows = [];
  for (var key in updates) {
    if (!Object.prototype.hasOwnProperty.call(updates, key)) continue;
    var val = updates[key];
    if (keyToRow[key]) {
      var cell = settingsSheet.getRange(keyToRow[key], 2);
      if (typeof val === 'string') cell.setNumberFormat('@');
      cell.setValue(val);
    } else {
      newRows.push([key, val]);
    }
  }

  if (newRows.length > 0) {
    var startRow = settingsSheet.getLastRow() + 1;
    settingsSheet.getRange(startRow, 1, newRows.length, 2).setNumberFormat('@');
    settingsSheet.getRange(startRow, 1, newRows.length, 2).setValues(newRows);
  }

  return true;
}

function handleAdminUpdateMoney(room, studentNos, amount, note) {
  var roomStr = normalizeRoomValue(room);
  amount = Number(amount);
  if (!isFinite(amount) || amount === 0) {
    throw new Error('จำนวนเงินไม่ถูกต้อง');
  }
  if (!studentNos || !studentNos.length) {
    return { success: true, updated: 0 };
  }

  var sheet = getClassroomSheet(roomStr);
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return { success: true, updated: 0 };

  // Read only Columns A & B (money, no) ONCE
  var data = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  var noToIdx = {};
  var moneyCol = [];
  for (var r = 0; r < data.length; r++) {
    var currentMoney = toSafeNumber(data[r][0]);
    moneyCol.push([currentMoney]);
    if (data[r][1] !== '' && data[r][1] !== null) {
      noToIdx[Number(data[r][1])] = r;
    }
  }

  var seen = {};
  var updated = 0;
  var txRows = [];
  var nowIso = new Date().toISOString();
  var type = amount >= 0 ? 'admin_add' : 'admin_deduct';
  var defaultNote = amount >= 0 ? 'ครูซิ้มเพิ่มเงิน' : 'ครูซิ้มหักเงิน';
  var noteStr = note ? String(note) : defaultNote;

  for (var i = 0; i < studentNos.length; i++) {
    var no = Number(studentNos[i]);
    if (!isFinite(no) || seen[no]) continue;
    seen[no] = true;

    var idx = noToIdx[no];
    if (idx === undefined) continue;

    var oldMoney = moneyCol[idx][0];
    var newMoney = oldMoney + amount;
    if (newMoney < 0) newMoney = 0;
    var actualDelta = newMoney - oldMoney;

    moneyCol[idx][0] = newMoney;
    updated++;

    txRows.push([
      nowIso,
      type,
      'admin',
      roomStr + '#' + no,
      Math.abs(actualDelta),
      actualDelta > 0 ? actualDelta : 0,
      noteStr,
    ]);
  }

  if (updated > 0) {
    // Write all updated balances in 1 single RPC
    sheet.getRange(2, 1, moneyCol.length, 1).setValues(moneyCol);
    // Write all transaction logs in 1 single RPC
    appendTransactionsBatch(txRows);
  }

  return { success: true, updated: updated };
}

function handleGetAllPendingLotteries(filterRoom) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var lottoSheet = ss.getSheetByName('System_Lotteries');
  if (!lottoSheet) return [];

  var targetRoom =
    filterRoom && String(filterRoom).trim() !== 'ALL' ? normalizeRoomValue(filterRoom) : '';
  var data = lottoSheet.getDataRange().getValues();
  var result = [];

  for (var i = 1; i < data.length; i++) {
    var status = String(data[i][5] || '').trim().toLowerCase();
    if (status !== 'pending') continue;
    var rowRoom = normalizeRoomValue(data[i][1]);
    if (targetRoom && rowRoom !== targetRoom) continue;

    var roundDateStr =
      data[i][0] instanceof Date
        ? Utilities.formatDate(data[i][0], 'Asia/Bangkok', 'yyyy-MM-dd')
        : String(data[i][0] || '');

    result.push({
      roundDate: roundDateStr,
      room: rowRoom,
      no: Number(data[i][2]),
      name: String(data[i][3] || ''),
      ticketNumber: normalizeTicketValue(data[i][4]),
      status: 'pending',
      prizeWon: 0,
    });
  }
  return result;
}

function handleDrawLotto(drawResult, targetRoom) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var lottoSheet = ss.getSheetByName('System_Lotteries');
  var settingsSheet = ss.getSheetByName('System_Settings');

  var filterRoom =
    targetRoom && String(targetRoom).trim() !== 'ALL' ? normalizeRoomValue(targetRoom) : '';

  // Read prize amounts from settings (for legacy money-mode compatibility)
  var settingsData = settingsSheet ? settingsSheet.getDataRange().getValues() : [];
  var prizes = {};
  for (var s = 1; s < settingsData.length; s++) {
    prizes[String(settingsData[s][0])] = Number(settingsData[s][1]);
  }

  var prize1st = prizes['prize_1st'] || 100000;
  var prizeFront3 = prizes['prize_front3'] || 20000;
  var prizeBack3 = prizes['prize_back3'] || 20000;
  var prizeBack2 = prizes['prize_back2'] || 10000;

  var data = lottoSheet.getDataRange().getValues();
  if (data.length < 2) {
    return { winners: [], totalPaid: 0 };
  }

  var winners = [];
  var totalPaid = 0;
  var statusPrizeCol = [];
  var hasStatusChanges = false;
  var txRows = [];
  var nowIso = new Date().toISOString();
  var dr = drawResult || {};

  for (var i = 1; i < data.length; i++) {
    var currentStatus = String(data[i][5] || '').trim().toLowerCase();
    var currentPrize = Number(data[i][6]) || 0;
    var rowRoom = normalizeRoomValue(data[i][1]);

    if (currentStatus !== 'pending' || (filterRoom && rowRoom !== filterRoom)) {
      statusPrizeCol.push([data[i][5], currentPrize]);
      continue;
    }

    var ticket = normalizeTicketValue(data[i][4]);
    var prizeTotal = 0;
    var prizeTypes = [];

    if (dr.prize1st && ticket === String(dr.prize1st)) {
      prizeTotal += prize1st;
      prizeTypes.push('รางวัลที่ 1');
    }
    if (dr.front3 && ticket.substring(0, 3) === String(dr.front3)) {
      prizeTotal += prizeFront3;
      prizeTypes.push('เลขหน้า 3 ตัว');
    }
    if (dr.back3 && ticket.substring(3) === String(dr.back3)) {
      prizeTotal += prizeBack3;
      prizeTypes.push('เลขท้าย 3 ตัว');
    }
    if (dr.back2 && ticket.substring(4) === String(dr.back2)) {
      prizeTotal += prizeBack2;
      prizeTypes.push('เลขท้าย 2 ตัว');
    }

    statusPrizeCol.push(['checked', prizeTotal]);
    hasStatusChanges = true;

    if (prizeTotal > 0) {
      var no = Number(data[i][2]);
      var name = String(data[i][3] || '');

      var studentSheet = getClassroomSheet(rowRoom);
      var studentRow = findStudentRow(studentSheet, no);
      if (studentRow !== -1) {
        var currentMoney = toSafeNumber(studentSheet.getRange(studentRow, 1).getValue());
        studentSheet.getRange(studentRow, 1).setValue(currentMoney + prizeTotal);
      }

      totalPaid += prizeTotal;
      winners.push({
        room: rowRoom,
        no: no,
        name: name,
        ticketNumber: ticket,
        prizeType: prizeTypes.join(', '),
        prizeAmount: prizeTotal,
      });

      txRows.push([
        nowIso,
        'lotto_prize',
        'system',
        rowRoom + '#' + no,
        0,
        prizeTotal,
        'ถูกรางวัล: ' + prizeTypes.join(', ') + ' เลข ' + ticket,
      ]);
    }
  }

  // Batch write status (Col F) and prize_won (Col G) in 1 single RPC
  if (hasStatusChanges) {
    lottoSheet.getRange(2, 6, statusPrizeCol.length, 2).setValues(statusPrizeCol);
  }
  if (txRows.length > 0) {
    appendTransactionsBatch(txRows);
  }

  return { winners: winners, totalPaid: totalPaid };
}
