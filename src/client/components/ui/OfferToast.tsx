import { show } from "./Toast";

interface OfferToastProps {
  message: string;
  description: string;
  action: { label: string; onClick: () => void };
  onClose: () => void;
}

function OfferToast({ message, description, action, onClose }: OfferToastProps) {
  return (
    <div role="status" className="bg-toast text-toast-fg shadow-float w-full rounded-md p-4">
      <p className="text-body font-semibold">{message}</p>
      <p className="text-small mt-0.5 opacity-70">{description}</p>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className="pressable focus-ring touch-target bg-toast-fg text-toast text-small relative h-9 rounded-sm px-4 font-semibold"
          onClick={() => {
            onClose();
            action.onClick();
          }}
        >
          {action.label}
        </button>
        <button
          type="button"
          className="pressable focus-ring touch-target hover:bg-toast-fg/15 text-small relative h-9 rounded-sm px-4 font-semibold"
          onClick={onClose}
        >
          Not now
        </button>
      </div>
    </div>
  );
}

/**
 * A quiet offer that stays until answered: the words on a full-width line, one action and "Not now" in a row
 * beneath (the person's choice; the caller never repeats it).
 */
export const offer = (message: string, description: string, action: OfferToastProps["action"]) =>
  show((t) =>
    t.custom(
      (id) => <OfferToast message={message} description={description} action={action} onClose={() => t.dismiss(id)} />,
      { duration: Number.POSITIVE_INFINITY, dismissible: true },
    ),
  );
