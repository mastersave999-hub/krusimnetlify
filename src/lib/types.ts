export interface StudentScores {
  midCollect30: number | string;
  midExam20: number | string;
  midTotal50: number | string;
  finalCollect30: number | string;
  finalExam20: number | string;
  finalTotal50: number | string;
  total100: number | string;
  grade: string | number;
}

export interface StudentAssignment {
  name: string;
  value: string | number;
  index: number;
  isSummary?: boolean;
}

export interface Student {
  money: number;
  no: number;
  name: string;
  scores: StudentScores;
  assignments?: StudentAssignment[];
  lastUpdated?: string;
  pin: string;
  redeemedPoints: number;
}

export interface LotteryTicket {
  roundDate: string;
  room: string;
  no: number;
  name: string;
  ticketNumber: string;
  status: "pending" | "checked" | string;
  prizeWon: number;
  prizeType?: string;
  prizeReward?: string;
}

export interface Transaction {
  timestamp: string;
  type:
    | "transfer_out"
    | "transfer_in"
    | "buy_lotto"
    | "lotto_prize"
    | "redeem_points"
    | "admin_add"
    | "admin_deduct"
    | string;
  fromRoomNo: string;
  toRoomNo: string;
  amount: number;
  netReceived: number;
  note: string;
}

export interface Settings {
  admin_password: string | number;
  prize_1st: number;
  prize_front3: number;
  prize_back3: number;
  prize_back2: number;
}

export interface DrawResult {
  prize1st: string;
  front3: string;
  back3: string;
  back2: string;
}

export interface LottoWinner {
  room: string;
  no: number;
  name: string;
  ticketNumber: string;
  prizeType: string;
  prizeAmount: number;
  prizeReward?: string;
  cardsCount?: number;
  realCashAmount?: number;
}

export interface DrawLottoResponse {
  room?: string;
  winners: LottoWinner[];
  totalPaid: number;
  totalCards?: number;
  totalRealCash?: number;
  drawResult?: DrawResult;
}

export interface LastDraw {
  drawnAt: string;
  room?: string;
  drawResult: Partial<DrawResult>;
  winners: LottoWinner[];
  totalPaid: number;
  totalCards?: number;
  totalRealCash?: number;
  rewardMode?: "cards" | "money";
}
