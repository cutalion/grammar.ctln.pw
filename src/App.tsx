import { useEffect, useRef, useState } from "react";
import { useSettings } from "./hooks/useSettings";
import { useCorrections } from "./hooks/useCorrections";
import { useTheme } from "./hooks/useTheme";
import { AuthResult, connectOpenRouter } from "./providers/openrouterAuth";
import { OpenRouterConnect } from "./components/OpenRouterConnect";
import { Composer } from "./components/Composer";
import { CorrectionItem } from "./components/CorrectionItem";
import { SettingsPanel } from "./components/SettingsPanel";
import { ProviderPicker } from "./components/ProviderPicker";
import { ThemePicker } from "./components/ThemePicker";
import { Icon, IconButton, faArrowUp, faGear, faXmark } from "./components/Icon";
import { ProviderConfig } from "./providers/types";
import { adapters } from "./providers";
import { getActiveConfig } from "./storage/settings";

const MODELS_STALE_MS = 24 * 60 * 60 * 1000;

export default function App({ auth }: { auth: AuthResult }) {
  const [authError, setAuthError] = useState(auth.error);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [settings, setSettings] = useSettings();
  const { items, correct, retry, remove, clear } = useCorrections();
  const [showSettings, setShowSettings] = useState(false);
  const [composerOutOfView, setComposerOutOfView] = useState(false);
  useTheme(settings.theme ?? "system");

  const mainRef = useRef<HTMLElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);

  const activeConfig = getActiveConfig(settings);

  useEffect(() => {
    if (!composerRef.current || !mainRef.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => setComposerOutOfView(!entry.isIntersecting),
      { root: mainRef.current, threshold: 0 },
    );
    observer.observe(composerRef.current);
    return () => observer.disconnect();
  }, []);

  const connect = async () => {
    if (
      items.some((item) => item.status === "pending" || item.suggestion?.status === "pending") &&
      !confirm("Signing in will interrupt corrections in progress. Continue?")
    ) return;
    const existing = settings.configs.find((c) => c.providerId === "openrouter");
    await connectOpenRouter(textareaRef.current?.value ?? "", existing?.id);
  };

  // OAuth connections are usable immediately. Load the rest of the picker
  // in the background, using the same refresh path as a manual selection.
  const initialConfig = useRef(activeConfig);
  useEffect(() => {
    const cfg = initialConfig.current;
    initialConfig.current = undefined;
    if (
      cfg?.providerId === "openrouter" &&
      cfg.model === adapters.openrouter.defaultModel &&
      !cfg.modelsFetchedAt
    ) refreshModels(cfg);
  }, []);

  function refreshModels(cfg: ProviderConfig) {
    if (!cfg.apiKey) return;
    const stale =
      !cfg.modelsFetchedAt ||
      Date.now() - cfg.modelsFetchedAt > MODELS_STALE_MS;
    if (!stale) return;
    void adapters[cfg.providerId]
      .listModels(cfg)
      .then((list) => {
        const defaultModel = adapters[cfg.providerId].defaultModel;
        setSettings((prev) => ({
          ...prev,
          configs: prev.configs.map((c) => {
            if (c.id !== cfg.id || c.apiKey !== cfg.apiKey) return c;
            const nextModel =
              list.length === 0
                ? c.model
                : list.includes(c.model)
                  ? c.model
                  : list.includes(defaultModel)
                    ? defaultModel
                    : list[0];
            return {
              ...c,
              models: list,
              modelsFetchedAt: Date.now(),
              model: nextModel,
            };
          }),
        }));
      })
      .catch(() => {
        // Silent — background refresh shouldn't disturb a selection that worked.
      });
  }

  const handleSubmit = (text: string) => {
    if (!activeConfig) {
      setShowSettings(true);
      return;
    }
    void correct(text, activeConfig, settings.systemPrompt, settings.suggestionPrompt);
  };

  const handleRetry = (id: string, slice: "corrected" | "suggested") => {
    if (!activeConfig) {
      setShowSettings(true);
      return;
    }
    void retry(id, slice, activeConfig, settings.systemPrompt, settings.suggestionPrompt);
  };

  const scrollToTop = () => {
    mainRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const reversed = [...items].reverse();

  return (
    <div className="flex h-[100dvh] flex-col">
      <header className="flex items-center justify-end gap-2 border-b border-neutral-200 bg-white px-3 py-2 dark:border-gh-border-muted dark:bg-gh-surface">
        <ProviderPicker
          settings={settings}
          onSelect={(configId, model) => {
            setSettings({
              ...settings,
              activeConfigId: configId,
              configs: settings.configs.map((c) =>
                c.id === configId ? { ...c, model } : c,
              ),
            });
            const cfg = settings.configs.find((c) => c.id === configId);
            if (cfg) refreshModels(cfg);
          }}
          onOpenSettings={() => setShowSettings(true)}
        />
        <IconButton
          icon={faGear}
          label="Settings"
          onClick={() => setShowSettings(true)}
        />
        <ThemePicker
          value={settings.theme ?? "system"}
          onChange={(theme) => setSettings({ ...settings, theme })}
        />
      </header>

      <main
        ref={mainRef}
        className="relative flex-1 overflow-y-auto px-3 py-4 sm:px-4"
      >
        <div className="mx-auto max-w-2xl space-y-4">
          <div ref={composerRef}>
            {authError && (
              <div role="alert" className="mb-3 flex items-center justify-between gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
                {authError}
                <IconButton icon={faXmark} label="Dismiss" variant="ghost" onClick={() => setAuthError(undefined)} />
              </div>
            )}
            <Composer
              initialText={auth.text}
              textareaRef={textareaRef}
              onSubmit={handleSubmit}
              disabled={!activeConfig}
            />
            {!activeConfig && (
              <div className="space-y-2 pt-4 text-center">
                <OpenRouterConnect onConnect={connect} />
                <button
                  type="button"
                  onClick={() => setShowSettings(true)}
                  className="text-xs text-neutral-500 underline hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-300"
                >
                  Add an API key in Settings
                </button>
              </div>
            )}
          </div>

          {items.length === 0 ? (
            <div className="pt-8 text-center text-sm text-neutral-500">
              Paste or type text above to correct it. Each correction is saved
              locally.
            </div>
          ) : (
            reversed.map((item) => (
              <CorrectionItem
                key={item.id}
                item={item}
                onDelete={remove}
                onRetry={handleRetry}
              />
            ))
          )}
        </div>

        {composerOutOfView && (
          <button
            onClick={scrollToTop}
            aria-label="Scroll to top"
            className="fixed bottom-4 right-4 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-neutral-300 bg-white shadow-lg transition hover:bg-neutral-100 dark:border-gh-border dark:bg-gh-surface dark:hover:bg-gh-overlay"
            style={{ bottom: "calc(1rem + env(safe-area-inset-bottom, 0px))" }}
          >
            <Icon icon={faArrowUp} size="lg" className="text-neutral-400" />
          </button>
        )}
      </main>

      {showSettings && (
        <SettingsPanel
          settings={settings}
          onChange={setSettings}
          onConnectOpenRouter={connect}
          onClose={() => setShowSettings(false)}
          historyCount={items.length}
          onClearHistory={clear}
        />
      )}
    </div>
  );
}
