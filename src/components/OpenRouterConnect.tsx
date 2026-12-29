import { useState } from "react";

interface Props {
  onConnect: () => Promise<void>;
  reconnect?: boolean;
}

export function OpenRouterConnect({ onConnect, reconnect }: Props) {
  const [error, setError] = useState("");

  const connect = async () => {
    setError("");
    try {
      await onConnect();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open OpenRouter.");
    }
  };

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={connect}
        className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
      >
        {reconnect ? "Reconnect with OpenRouter" : "Connect with OpenRouter"}
      </button>
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        {reconnect
          ? "Replaces the saved key and switches to automatic free model selection."
          : "OpenRouter picks a free model for each request. You can change it in the top bar."}
      </p>
      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
