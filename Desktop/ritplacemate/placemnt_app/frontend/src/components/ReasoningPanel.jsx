import { useEffect, useRef, useState } from "react";

export default function ReasoningPanel({ content, isStreaming }) {
  const [open, setOpen] = useState(false);
  const [userToggled, setUserToggled] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (userToggled) return;
    if (isStreaming && content) setOpen(true);
    else if (!isStreaming) setOpen(false);
  }, [isStreaming, content, userToggled]);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [content, open]);

  if (!content && !isStreaming) return null;

  const label = isStreaming ? "Thinking" : "Reasoning";

  return (
    <div className="reasoning-panel">
      <button
        type="button"
        className="reasoning-panel__trigger"
        onClick={() => {
          setUserToggled(true);
          setOpen((v) => !v);
        }}
      >
        <span className={`reasoning-panel__chevron${open ? " reasoning-panel__chevron--open" : ""}`}>
          ▸
        </span>
        <span>{label}</span>
        {isStreaming && <span className="reasoning-panel__pulse" />}
      </button>
      {open && (
        <div ref={scrollRef} className="reasoning-panel__content">
          {content || "…"}
        </div>
      )}
    </div>
  );
}
