import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { tr } from '../i18n';
import { Dialog } from './Dialog';

type Confirmation = {
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
};
type Request = Confirmation & { owner: string; resolve: (accepted: boolean) => void };
type Service = {
  ask: (options: Confirmation, owner: string) => Promise<boolean>;
  cancel: (owner: string) => void;
};
const Context = createContext<Service | null>(null);

/** One confirmation at a time; replaced requests and departing callers cancel safely. */
export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  const pending = useRef<Request | null>(null);
  const finish = useCallback((accepted: boolean) => {
    const current = pending.current;
    pending.current = null;
    setRequest(null);
    current?.resolve(accepted);
  }, []);
  const [service] = useState<Service>(() => ({
    ask: (options, owner) => new Promise(resolve => {
      pending.current?.resolve(false);
      const next = { ...options, owner, resolve };
      pending.current = next;
      setRequest(next);
    }),
    cancel: owner => { if (pending.current?.owner === owner) finish(false); },
  }));
  useEffect(() => () => {
    pending.current?.resolve(false);
    pending.current = null;
  }, []);

  return (
    <Context.Provider value={service}>
      {children}
      {request && createPortal(
        <Dialog title={request.title} width="narrow" className="confirmation" blocking
          descriptionId="confirmation-message" onClose={() => finish(false)}>
          <p id="confirmation-message" className="confirmation__message">{request.message}</p>
          <div className="confirmation__actions">
            <button type="button" className="btn-ghost" onClick={() => finish(false)}>{tr("Cancelar")}</button>
            <button type="button" className={`btn-hero${request.destructive ? ' confirmation__destructive' : ''}`}
              onClick={() => finish(true)}>{request.confirmLabel}</button>
          </div>
        </Dialog>, document.body,
      )}
    </Context.Provider>
  );
}

export function useConfirmation() {
  const service = useContext(Context);
  if (!service) throw new Error('useConfirmation requires ConfirmationProvider');
  const owner = useId();
  useEffect(() => () => service.cancel(owner), [service, owner]);
  return useCallback((options: Confirmation) => service.ask(options, owner), [service, owner]);
}
