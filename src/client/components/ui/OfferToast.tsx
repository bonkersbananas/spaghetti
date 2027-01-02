interface OfferToastProps {
  message: string;
  description: string;
  action: { label: string; onClick: () => void };
  onClose: () => void;
}

/** What `toast.offer` draws (Toast.tsx). */
export function OfferToast({ message, description, action, onClose }: OfferToastProps) {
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
