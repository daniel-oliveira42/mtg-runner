import { tr } from '../i18n';
/**
 * "Como você quer aparecer na mesa?" (polimento §4.2): the nickname kept on
 * this device (settings.ts `nickname`), defaulting to the login name, edited
 * in Settings and in the waiting room. The draft is local while typing and saved on Enter or blur, tidied
 * the way the room keeps it; `onSave` hears the saved value (the waiting room
 * sends it with the claim).
 */
import { useEffect, useRef, useState } from 'react';
import { cleanNickname, getSettings, NICKNAME_MAX, updateSettings } from '../game/settings';
import { useAccessIdentity } from '../game/accessIdentity';
import { playerNickname, usePlayerNickname } from '../game/playerProfile';

export function NicknameField({ label, hint, autoFocus, onSave }: {
  label: string;
  hint?: string;
  autoFocus?: boolean;
  onSave?: (nickname: string) => void;
}) {
  const saved = usePlayerNickname();
  const identity = useAccessIdentity();
  const [draft, setDraft] = useState(saved);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setDraft(saved);
  }, [saved]);

  const commit = () => {
    if (!editing.current) return;
    const next = cleanNickname(draft);
    editing.current = false;
    setDraft(playerNickname(next, identity));
    if (next === getSettings().nickname) return;
    updateSettings({ nickname: next });
    onSave?.(next);
  };

  return (
    <label className="nickname">
      <span className="nickname__label">{label}</span>
      <input
        className="field-input nickname__input"
        value={draft}
        maxLength={NICKNAME_MAX + 8}
        placeholder={tr("seu apelido")}
        autoFocus={autoFocus}
        autoComplete="nickname"
        onChange={(e) => { editing.current = true; setDraft(e.target.value); }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      {hint ? <span className="nickname__hint">{hint}</span> : null}
    </label>
  );
}
