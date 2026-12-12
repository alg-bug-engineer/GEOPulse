import React from 'react'
import { useAppStore } from '../store/useAppStore'

const TOAST_STYLES: Record<string, string> = {
  success: 'bg-emerald-900 text-emerald-50 border-emerald-700',
  error: 'bg-rose-900 text-rose-50 border-rose-700',
  warning: 'bg-amber-900 text-amber-50 border-amber-700',
  info: 'bg-zinc-900 text-zinc-50 border-zinc-700'
}

export const ToastContainer: React.FC = () => {
  const toasts = useAppStore((s) => s.toasts)
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto px-3.5 py-2 rounded-md border shadow-lg text-[12px] font-medium transition-all ${
            TOAST_STYLES[t.type] || TOAST_STYLES.info
          }`}
        >
          {t.msg}
        </div>
      ))}
    </div>
  )
}
