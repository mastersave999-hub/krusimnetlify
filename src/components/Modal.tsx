"use client";

import { X } from "lucide-react";
import type { ReactNode } from "react";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}

export function Modal({ isOpen, onClose, title, children }: ModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in">
      <div className="glass-card rounded-2xl w-full max-w-md p-5 animate-slide-up border border-krusim-border">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-krusim-white">{title}</h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-krusim-muted hover:text-krusim-white hover:bg-krusim-dark transition-colors"
            aria-label="ปิด"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
