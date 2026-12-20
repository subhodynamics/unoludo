import React, { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import type { ChatMessage } from '../types';

interface ChatBoxProps {
  messages: ChatMessage[];
  mySeat: number;
  compact?: boolean;
  onSend: (text: string) => void;
}

const QUICK_CHIPS = ['Nice move!', 'Watch out!', 'Your turn', 'GG!'];

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function ChatBox({ messages, mySeat, compact = false, onSend }: ChatBoxProps) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setDraft('');
  };

  return (
    <div className={`chat-box ${compact ? 'chat-box--compact' : ''}`}>
      <ul ref={listRef} className="chat-messages" aria-live="polite">
        {messages.length === 0 ? (
          <li className="chat-empty">
            Table chat is open. Messages stay saved on your device.
          </li>
        ) : (
          messages.map((m) => {
            const isMine = m.senderSeat === mySeat;
            return (
              <li
                key={m.id}
                className={`chat-msg chat-msg--${m.senderColor} ${isMine ? 'is-mine' : ''}`}
              >
                <div className="chat-msg-meta">
                  <span
                    className={`chat-pawn-badge chat-pawn-badge--${m.senderColor}`}
                    aria-hidden="true"
                  />
                  <span className="chat-sender">
                    {isMine ? `${m.senderName} (You)` : m.senderName}
                  </span>
                  <span className="chat-time tabular-num">{formatTime(m.timestamp)}</span>
                </div>
                <div className="chat-bubble">{m.text}</div>
              </li>
            );
          })
        )}
      </ul>

      <div className="chat-quick-row" aria-label="Quick reactions">
        {QUICK_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            className="chat-chip-btn"
            onClick={() => onSend(chip)}
          >
            {chip}
          </button>
        ))}
      </div>

      <form className="chat-form" onSubmit={handleSubmit}>
        <input
          type="text"
          className="text-input chat-input"
          maxLength={240}
          placeholder="Say something…"
          aria-label="Chat message"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button
          type="submit"
          className="btn btn--primary btn--sm chat-send-btn"
          disabled={!draft.trim()}
          aria-label="Send message"
        >
          <Send className="btn-icon" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
