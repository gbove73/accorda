'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  Check,
  ExternalLink,
  Expand,
  Gauge,
  House,
  LockKeyhole,
  Mic,
  MicOff,
  RotateCcw,
  Sparkles,
  X,
  Volume2,
  Waves,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { Progress } from '@/components/ui/progress';
import { Slider } from '@/components/ui/slider';
import {
  type PolyphonicMeasurement,
  type TunerMode,
  useTuner,
} from '@/hooks/use-tuner';
import { useTunerWebMcp } from '@/hooks/use-tuner-webmcp';
import { CHANGELOG_RELEASES } from '@/lib/changelog';
import {
  frequencyToNote,
  getClosestString,
  getPresetFrequencyRange,
  INSTRUMENT_PRESETS,
  type InstrumentString,
  midiToFrequency,
} from '@/lib/music';
import { RELEASE } from '@/lib/release';

const DIAL_TICKS = Array.from({ length: 21 }, (_, index) => index);
const HISTORY_CAPACITY = 56;
const PRECISION_TOLERANCE_CENTS = 1;
const POLYPHONIC_TOLERANCE_CENTS = 2;
const POLYPHONIC_LED_CENTS = [20, 15, 10, 5, 0, -5, -10, -15, -20];

const SETTINGS_KEY = 'accorda.settings.v1';

type HoldState = {
  index: number;
  startedAt: number;
};

/**
 * Superficie principale dell'accordatore. Tutta l'elaborazione audio resta nel browser:
 * il componente riceve soltanto misure numeriche prodotte dall'hook dedicato.
 */
export default function TunerClient() {
  const [presetId, setPresetId] = useState('guitar-standard');
  const [referencePitch, setReferencePitch] = useState(440);
  const [sensitivity, setSensitivity] = useState(72);
  const [mode, setMode] = useState<TunerMode>('auto');
  const [neck, setNeck] = useState<'fender' | 'gibson'>('fender');
  const [strobe, setStrobe] = useState(false);
  const [beep, setBeep] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [isChangelogOpen, setIsChangelogOpen] = useState(false);
  const [tunedStrings, setTunedStrings] = useState<Set<number>>(new Set());
  const [history, setHistory] = useState<number[]>([]);
  const holdStateRef = useRef<HoldState | null>(null);
  const polyphonicHoldRef = useRef(new Map<number, number>());

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
        const savedPreset = INSTRUMENT_PRESETS.find((item) => item.id === saved?.presetId);
        if (savedPreset) setPresetId(savedPreset.id);
        if (saved?.mode === 'auto' || saved?.mode === 'precision' ||
            (saved?.mode === 'polyphonic' && (savedPreset ?? INSTRUMENT_PRESETS[0]).strings.length > 1)) {
          setMode(saved.mode);
        }
        if (Number.isInteger(saved?.referencePitch) && saved.referencePitch >= 415 && saved.referencePitch <= 466) {
          setReferencePitch(saved.referencePitch);
        }
        if (Number.isInteger(saved?.sensitivity) && saved.sensitivity >= 30 && saved.sensitivity <= 100) {
          setSensitivity(saved.sensitivity);
        }
        setNeck(saved?.neck === 'gibson' ? 'gibson' : 'fender');
        setStrobe(saved?.mode === 'precision' && saved?.strobe === true);
        setBeep(saved?.beep === true);
      } catch {
        // Il sito resta utilizzabile anche se il browser blocca la memoria locale.
      }
      setSettingsLoaded(true);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!settingsLoaded) return;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        presetId, referencePitch, sensitivity, mode, neck, strobe, beep,
      }));
    } catch {
      // Le impostazioni rimangono attive per la sessione corrente.
    }
  }, [settingsLoaded, presetId, referencePitch, sensitivity, mode, neck, strobe, beep]);

  useEffect(() => {
    if (!isChangelogOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsChangelogOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [isChangelogOpen]);

  const preset = useMemo(
    () =>
      INSTRUMENT_PRESETS.find((candidate) => candidate.id === presetId) ??
      INSTRUMENT_PRESETS[0],
    [presetId],
  );
  const frequencyRange = useMemo(
    () => getPresetFrequencyRange(preset),
    [preset],
  );
  const targetFrequencies = useMemo(
    () => preset.strings.map((string) => midiToFrequency(string.midi, referencePitch)),
    [preset, referencePitch],
  );
  const {
    activeMode,
    playCenteredBeep,
    detection,
    error,
    isListening,
    polyphonicDetections,
    resetMeasurements,
    start,
    stop,
  } = useTuner({
    maxFrequency: frequencyRange.max,
    minFrequency: frequencyRange.min,
    mode,
    sensitivity,
    targetFrequencies,
  });
  const handlePresetChange = useCallback((nextPresetId: string) => {
    const nextPreset = INSTRUMENT_PRESETS.find((candidate) => candidate.id === nextPresetId);
    setPresetId(nextPresetId);
    if ((!nextPreset || nextPreset.strings.length < 2) && mode === 'polyphonic') {
      setMode('precision');
    }
    setTunedStrings(new Set());
    setHistory([]);
    holdStateRef.current = null;
    polyphonicHoldRef.current.clear();
    resetMeasurements();
  }, [mode, resetMeasurements]);
  const handleModeChange = useCallback((nextMode: TunerMode, useStrobe = false) => {
    if (nextMode === 'polyphonic' && preset.strings.length < 2) return;
    resetMeasurements();
    setHistory([]);
    holdStateRef.current = null;
    polyphonicHoldRef.current.clear();
    setMode(nextMode);
    setStrobe(useStrobe);
  }, [preset.strings.length, resetMeasurements]);

  const handleReferenceChange = useCallback((value: number) => {
    if (value === referencePitch) return;
    setReferencePitch(value);
    setTunedStrings(new Set());
    setHistory([]);
    holdStateRef.current = null;
    polyphonicHoldRef.current.clear();
    resetMeasurements();
  }, [referencePitch, resetMeasurements]);

  useTunerWebMcp({
    mode,
    presetId,
    referencePitch,
    sensitivity,
    setMode: handleModeChange,
    setPresetId: handlePresetChange,
    setReferencePitch: handleReferenceChange,
    setSensitivity,
  });

  const chromaticNote = detection
    ? frequencyToNote(detection.frequency, referencePitch)
    : null;
  const closestString = detection
    ? getClosestString(detection.frequency, preset, referencePitch)
    : null;
  const assistedTarget =
    closestString && Math.abs(closestString.cents) <= 120
      ? closestString
      : null;
  const displayedNote = assistedTarget
    ? {
        cents: assistedTarget.cents,
        label: assistedTarget.string.note.slice(0, -1),
        octave: Number(assistedTarget.string.note.slice(-1)),
      }
    : chromaticNote;
  const cents = displayedNote?.cents ?? 0;
  const detectedFrequency = detection?.frequency;
  const detectedCents = displayedNote?.cents;
  const isInTune = Boolean(
    detection &&
      Math.abs(cents) <= PRECISION_TOLERANCE_CENTS &&
      detection.stability >= 64,
  );
  const hasPolyphonicSignal = polyphonicDetections.some(Boolean);
  const polyphonicTunedCount = preset.strings.reduce((count, _, index) => {
    const result = polyphonicDetections[index];
    return result && Math.abs(result.cents) <= POLYPHONIC_TOLERANCE_CENTS
      ? count + 1
      : count;
  }, 0);
  const hasCompletePolyphonicSnapshot =
    preset.strings.length > 0 &&
    polyphonicDetections.filter(Boolean).length === preset.strings.length;
  const isPolyphonicInTune =
    hasCompletePolyphonicSnapshot && polyphonicTunedCount === preset.strings.length;
  const displayMode = mode === 'auto' ? activeMode : mode;
  const stringStates = preset.strings.map((_, index) => {
    const polyphonic = polyphonicDetections[index];
    const active = displayMode === 'polyphonic'
      ? Boolean(polyphonic)
      : assistedTarget?.index === index;
    const centered = active
      ? displayMode === 'polyphonic'
        ? getPolyphonicTone(polyphonic?.cents) === 'perfect'
        : isInTune
      : tunedStrings.has(index);
    return { active, centered };
  });
  const hasSignal = displayMode === 'polyphonic' ? hasPolyphonicSignal : Boolean(detection);
  const dialAngle = Math.max(-50, Math.min(50, cents)) * 1.02;
  const historyPoints = history
    .map((value, index) => {
      const x = (index / Math.max(1, HISTORY_CAPACITY - 1)) * 100;
      const y = 50 - Math.max(-50, Math.min(50, value));
      return `${x},${y}`;
    })
    .join(' ');

  useEffect(() => {
    if (detectedFrequency === undefined || detectedCents === undefined) {
      return;
    }

    const frameId = requestAnimationFrame(() => {
      setHistory((current) => [...current, detectedCents].slice(-HISTORY_CAPACITY));
    });
    return () => cancelAnimationFrame(frameId);
  }, [detectedCents, detectedFrequency]);

  useEffect(() => {
    if (displayMode === 'polyphonic' || !detection || !assistedTarget) {
      holdStateRef.current = null;
      return;
    }

    if (tunedStrings.has(assistedTarget.index)) {
      holdStateRef.current = null;
      return;
    }

    const qualifies =
      Math.abs(assistedTarget.cents) <= PRECISION_TOLERANCE_CENTS &&
      detection.confidence >= 0.72 &&
      detection.stability >= 64;
    if (!qualifies) {
      holdStateRef.current = null;
      return;
    }

    const now = detection.measuredAt;
    const currentHold = holdStateRef.current;
    if (!currentHold || currentHold.index !== assistedTarget.index) {
      holdStateRef.current = { index: assistedTarget.index, startedAt: now };
      return;
    }

    if (now - currentHold.startedAt >= 650) {
      setTunedStrings((current) => new Set(current).add(assistedTarget.index));
      if (beep) playCenteredBeep();
      holdStateRef.current = null;
    }
  }, [assistedTarget, beep, detection, displayMode, playCenteredBeep, tunedStrings]);

  useEffect(() => {
    if (displayMode !== 'polyphonic') {
      polyphonicHoldRef.current.clear();
      return;
    }
    const confirmed: number[] = [];
    preset.strings.forEach((_, index) => {
      const result = polyphonicDetections[index];
      if (!result || Math.abs(result.cents) > POLYPHONIC_TOLERANCE_CENTS ||
          result.stability < 64 || tunedStrings.has(index)) {
        polyphonicHoldRef.current.delete(index);
        return;
      }
      const startedAt = polyphonicHoldRef.current.get(index) ?? result.measuredAt;
      polyphonicHoldRef.current.set(index, startedAt);
      if (result.measuredAt - startedAt >= 650) confirmed.push(index);
    });
    if (!confirmed.length) return;
    const frame = requestAnimationFrame(() => {
      setTunedStrings((current) => new Set([...current, ...confirmed]));
      if (beep) {
        polyphonicHoldRef.current.clear();
        playCenteredBeep();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [beep, displayMode, playCenteredBeep, polyphonicDetections, preset.strings, tunedStrings]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat) {
        return;
      }

      const target = event.target as HTMLElement | null;
      if (target?.matches('input, select, textarea, button')) {
        return;
      }

      event.preventDefault();
      if (isListening) {
        stop();
      } else {
        void start();
      }
    };

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [isListening, start, stop]);

  const status = getTuningStatus({ cents, hasSignal: Boolean(detection), isInTune });
  const selectedTone = assistedTarget?.string ?? preset.strings[0] ?? null;
  const completedStringCount = stringStates.filter((state) => state.centered).length;
  const stageTone = displayMode === 'polyphonic'
    ? (isPolyphonicInTune ? 'perfect' : 'idle')
    : status.tone;

  return (
    <main className="app-shell">
      <header className="site-header">
        <a className="brand" href="#top" aria-label="Accorda, torna all'inizio">
          <span className="brand-mark" aria-hidden="true">
            <AudioLines />
          </span>
          <span>
            <strong>ACCORDA</strong>
            <small>polyphonic tuner</small>
          </span>
        </a>
        <div className="header-actions">
          <a className="home-link" href="https://gianlucabove.it/">
            <House aria-hidden="true" />
            <span>gianlucabove.it</span>
          </a>
          <div className="privacy-chip">
            <LockKeyhole aria-hidden="true" />
            <span>Audio privato · elaborato sul dispositivo</span>
          </div>
          <div className="release-meta">
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setIsChangelogOpen(true)}
            >
              <span>{RELEASE.version}</span>
              <time dateTime={RELEASE.dateIso}>{RELEASE.dateLabel}</time>
            </button>
            <a
              href="https://github.com/gbove73/accorda/blob/main/CHANGELOG.md"
              target="_blank"
              rel="noreferrer"
            >
              CHANGELOG.md <ExternalLink aria-hidden="true" />
            </a>
          </div>
        </div>
      </header>

      {isChangelogOpen && (
        <dialog
          open
          className="changelog-overlay"
          aria-labelledby="changelog-title"
        >
          <section
            className="changelog-dialog"
          >
            <header>
              <div>
                <p className="overline">Cronologia delle pubblicazioni</p>
                <h2 id="changelog-title">Changelog</h2>
              </div>
              <button
                className="changelog-close"
                type="button"
                aria-label="Chiudi il changelog"
                onClick={() => setIsChangelogOpen(false)}
              >
                <X aria-hidden="true" />
              </button>
            </header>
            <div className="changelog-timeline">
              {CHANGELOG_RELEASES.map((release) => (
                <article className="changelog-release" key={release.version}>
                  <div className="changelog-marker" aria-hidden="true" />
                  <div className="changelog-release-heading">
                    <strong>v{release.version}</strong>
                    {release.date && <time dateTime={release.date}>{release.date}</time>}
                  </div>
                  {release.sections.map((section) => (
                    <div className="changelog-section" key={section.title}>
                      <h3>{section.title}</h3>
                      <ul>
                        {section.items.map((item) => <li key={item}>{item}</li>)}
                      </ul>
                    </div>
                  ))}
                </article>
              ))}
            </div>
          </section>
        </dialog>
      )}

      <section className="intro" id="top">
        <div>
          <p className="eyebrow">Precisione obiettivo ±1 cent · Risposta in tempo reale</p>
          <h1>Accorda il suono, non lo schermo.</h1>
        </div>
        <p>
          Controlla tutte le corde con una pennata oppure rifinisci una nota alla volta
          entro ±1 cent. L’analisi separa fondamentali e armoniche direttamente sul
          tuo dispositivo.
        </p>
      </section>

      <section className="tuner-workspace" aria-label="Accordatore">
        <aside className="control-panel instrument-panel">
          <div className="panel-heading">
            <span className="panel-icon"><Waves /></span>
            <div>
              <p className="overline">Configurazione</p>
              <h2>Strumento</h2>
            </div>
          </div>

          <label className="field-label" htmlFor="instrument-preset">
            Accordatura
          </label>
          <NativeSelect
            className="w-full"
            id="instrument-preset"
            value={presetId}
            onChange={(event) => handlePresetChange(event.target.value)}
          >
            {INSTRUMENT_PRESETS.map((candidate) => (
              <NativeSelectOption key={candidate.id} value={candidate.id}>
                {candidate.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>

          <label className="field-label neck-label" htmlFor="neck-style">Stile del manico</label>
          <NativeSelect
            className="w-full"
            id="neck-style"
            value={neck}
            onChange={(event) => setNeck(event.target.value === 'gibson' ? 'gibson' : 'fender')}
          >
            <NativeSelectOption value="fender">Fender</NativeSelectOption>
            <NativeSelectOption value="gibson">Gibson</NativeSelectOption>
          </NativeSelect>

          {preset.strings.length > 0 && (
            <NeckDisplay
              style={neck}
              strings={preset.strings}
              states={stringStates}
            />
          )}

          <div className="string-list" aria-label="Corde dell'accordatura selezionata">
            {preset.strings.length > 0 ? (
              preset.strings.map((string, index) => {
                const frequency = midiToFrequency(string.midi, referencePitch);
                const polyphonicResult = polyphonicDetections[index];
                const { active: isActive, centered: isComplete } = stringStates[index];
                return (
                  <button
                    className={`string-row${isActive ? ' is-active' : ''}${isComplete ? ' is-complete' : ''}`}
                    key={`${string.note}-${index}`}
                    type="button"
                    onClick={() => playReferenceTone(frequency)}
                    aria-label={`Riproduci la corda ${string.note}${isComplete ? ', centrata' : ''}, ${frequency.toFixed(2)} hertz`}
                  >
                    <span className="string-state" aria-hidden="true">
                      {isComplete ? <Check /> : index + 1}
                    </span>
                    <strong>{string.note}</strong>
                    <span>
                      {displayMode === 'polyphonic' && polyphonicResult
                        ? `${formatSigned(polyphonicResult.cents)} c`
                        : `${frequency.toFixed(2)} Hz`}
                    </span>
                    <Volume2 aria-hidden="true" />
                  </button>
                );
              })
            ) : (
              <div className="chromatic-card">
                <Sparkles aria-hidden="true" />
                <p><strong>Modalità cromatica</strong><br />Riconosce qualsiasi nota da C1 a C7.</p>
              </div>
            )}
          </div>

          {preset.strings.length > 0 && (
            <div className="tuning-progress">
              <div>
                <span>Sessione</span>
                <strong>{completedStringCount}/{preset.strings.length} corde</strong>
              </div>
              <Progress value={(completedStringCount / preset.strings.length) * 100} />
              <button
                type="button"
                onClick={() => {
                  setTunedStrings(new Set());
                  holdStateRef.current = null;
                  polyphonicHoldRef.current.clear();
                  resetMeasurements();
                }}
              >
                <RotateCcw aria-hidden="true" /> Azzera controllo
              </button>
            </div>
          )}
        </aside>

        <article className={`tuner-stage tone-${stageTone}`}>
          <div className="stage-topline">
            <div className="signal-state">
              <span className={`signal-dot${isListening ? ' is-live' : ''}`} />
              {isListening ? (hasSignal ? 'Segnale acquisito' : 'In ascolto…') : 'Microfono inattivo'}
            </div>
            <button type="button" className="fullscreen-button" onClick={toggleFullscreen}>
              <Expand aria-hidden="true" /> Schermo intero
            </button>
          </div>

          <fieldset className="mode-switch">
            <legend className="sr-only">Modalità di accordatura</legend>
            <button
              className={mode === 'auto' ? 'is-selected' : ''}
              aria-pressed={mode === 'auto'}
              type="button"
              onClick={() => handleModeChange('auto')}
            >
              Auto
            </button>
            <button
              className={mode === 'precision' && !strobe ? 'is-selected' : ''}
              aria-pressed={mode === 'precision' && !strobe}
              type="button"
              onClick={() => handleModeChange('precision')}
            >
              Ago · singola
            </button>
            <button
              className={strobe ? 'is-selected' : ''}
              aria-pressed={strobe}
              type="button"
              onClick={() => handleModeChange('precision', true)}
            >
              Strobo
            </button>
            <button
              className={mode === 'polyphonic' ? 'is-selected' : ''}
              aria-pressed={mode === 'polyphonic'}
              type="button"
              disabled={preset.strings.length < 2}
              onClick={() => handleModeChange('polyphonic')}
            >
              Poli · pennata
            </button>
          </fieldset>

          {displayMode === 'polyphonic' ? (
            <PolyphonicDisplay
              detections={polyphonicDetections}
              isComplete={hasCompletePolyphonicSnapshot}
              isInTune={isPolyphonicInTune}
              strings={preset.strings}
            />
          ) : (
            <>
              <div className="note-readout" aria-live="polite" aria-atomic="true">
                <p>{status.label}</p>
                <div className="note-line">
                  <span>{displayedNote?.label ?? '—'}</span>
                  {displayedNote && <sup>{displayedNote.octave}</sup>}
                </div>
                <strong>{detection ? `${formatSigned(cents)} cent` : 'Suona una nota pulita e sostenuta'}</strong>
              </div>

              {strobe ? <StrobeDisplay cents={cents} hasSignal={Boolean(detection)} /> : <div className="dial" aria-label={`Deviazione ${formatSigned(cents)} cent`}>
                <div className="dial-aura" />
                <div className="dial-ticks" aria-hidden="true">
                  {DIAL_TICKS.map((tick) => (
                    <i key={tick} style={{ transform: `rotate(${-51 + tick * 5.1}deg)` }} />
                  ))}
                </div>
                <span className="dial-zone" aria-hidden="true" />
                <span
                  className="dial-needle"
                  style={{ transform: `translateX(-50%) rotate(${dialAngle}deg)` }}
                  aria-hidden="true"
                />
                <span className="dial-pivot" aria-hidden="true" />
                <span className="dial-label dial-flat">♭ BASSA</span>
                <span className="dial-label dial-center">0</span>
                <span className="dial-label dial-sharp">ALTA ♯</span>
              </div>}

              <div className="history-card">
                <div className="history-heading">
                  <span><Activity aria-hidden="true" /> Traccia intonazione</span>
                  <span>−50 <b>0</b> +50</span>
                </div>
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <line x1="0" y1="50" x2="100" y2="50" />
                  <line className="limit-line" x1="0" y1="46" x2="100" y2="46" />
                  <line className="limit-line" x1="0" y1="54" x2="100" y2="54" />
                  {historyPoints && <polyline points={historyPoints} />}
                </svg>
              </div>
            </>
          )}

          {error && <p className="error-message" role="alert">{error}</p>}

          <Button
            className={`listen-button${isListening ? ' is-stopping' : ''}`}
            size="lg"
            onClick={() => (isListening ? stop() : void start())}
          >
            {isListening ? <MicOff /> : <Mic />}
            {isListening ? 'Interrompi ascolto' : 'Attiva il microfono'}
            <kbd>spazio</kbd>
          </Button>
        </article>

        <aside className="control-panel analysis-panel">
          <div className="panel-heading">
            <span className="panel-icon"><Gauge /></span>
            <div>
              <p className="overline">Telemetria</p>
              <h2>Analisi</h2>
            </div>
          </div>

          <fieldset className="tuner-preferences">
            <legend className="sr-only">Preferenze dell’accordatore</legend>
            <label><input type="checkbox" checked={beep}
              onChange={(event) => setBeep(event.target.checked)} /> Bip a corda centrata</label>
          </fieldset>

          <div className="metrics-grid">
            {displayMode === 'polyphonic' ? (
              <>
                <Metric label="Corde rilevate" value={polyphonicDetections.filter(Boolean).length.toString()} unit={`/${preset.strings.length}`} />
                <Metric label="Corde centrate" value={polyphonicTunedCount.toString()} unit={`/${preset.strings.length}`} tone={isPolyphonicInTune ? 'perfect' : 'idle'} />
                <Metric label="Tolleranza" value={`±${POLYPHONIC_TOLERANCE_CENTS}`} unit="cent" />
                <Metric label="Finestra" value="683" unit="ms" />
              </>
            ) : (
              <>
                <Metric label="Frequenza" value={detection ? detection.frequency.toFixed(2) : '—'} unit="Hz" />
                <Metric label="Deviazione" value={detection ? formatSigned(cents) : '—'} unit="cent" tone={status.tone} />
                <Metric label="Affidabilità" value={detection ? Math.round(detection.confidence * 100).toString() : '—'} unit="%" />
                <Metric label="Stabilità" value={detection ? Math.round(detection.stability).toString() : '—'} unit="%" />
              </>
            )}
          </div>

          <div className="control-group">
            <div className="control-label-row">
              <label htmlFor="reference-pitch">Riferimento A4</label>
              <output>{referencePitch} Hz</output>
            </div>
            <Slider
              id="reference-pitch"
              min={415}
              max={466}
              step={1}
              value={[referencePitch]}
              onValueChange={(value) =>
                handleReferenceChange(typeof value === 'number' ? value : (value[0] ?? 440))
              }
              aria-label="Frequenza di riferimento del La quattro"
            />
            <div className="preset-buttons" aria-label="Riferimenti rapidi">
              {[432, 440, 442].map((value) => (
                <button
                  className={referencePitch === value ? 'is-selected' : ''}
                  key={value}
                  type="button"
                  onClick={() => handleReferenceChange(value)}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>

          <div className="control-group">
            <div className="control-label-row">
              <label htmlFor="sensitivity">Sensibilità</label>
              <output>{sensitivity}%</output>
            </div>
            <Slider
              id="sensitivity"
              min={30}
              max={100}
              step={1}
              value={[sensitivity]}
              onValueChange={(value) =>
                setSensitivity(typeof value === 'number' ? value : (value[0] ?? 72))
              }
              aria-label="Sensibilità del rilevamento audio"
            />
            <p className="control-help">Aumentala per strumenti delicati; riducila in ambienti rumorosi.</p>
          </div>

          <div className="algorithm-card">
            <span>
              <Sparkles aria-hidden="true" />
              {displayMode === 'polyphonic' ? 'ACCORDA MULTI-PITCH FFT' : 'ACCORDA HYBRID YIN'}
            </span>
            <p>
              {displayMode === 'polyphonic'
                ? 'Spettro ad alta risoluzione, consenso tra parziali e soppressione delle interferenze tra corde.'
                : 'Periodicità normalizzata, verifica armonica, interpolazione sub-campione e filtro adattivo in dominio cent.'}
            </p>
            <div>
              <span>Precisione obiettivo</span>
              <strong>±1 cent*</strong>
            </div>
            <div>
              <span>Range</span>
              <strong>{frequencyRange.min}–{frequencyRange.max} Hz</strong>
            </div>
            <small>* Con segnale stabile e microfono adeguato.</small>
          </div>

          {selectedTone && (
            <button
              className="tone-button"
              type="button"
              onClick={() => playReferenceTone(midiToFrequency(selectedTone.midi, referencePitch))}
            >
              <span><Volume2 aria-hidden="true" /></span>
              <span><small>Tono guida</small><strong>{selectedTone.note}</strong></span>
              <span>Riproduci</span>
            </button>
          )}
        </aside>
      </section>

      <footer>
        <p><LockKeyhole aria-hidden="true" /> Nessuna registrazione, nessun upload, nessun account.</p>
        <p>Accorda · Web Audio API</p>
      </footer>
    </main>
  );
}

const HEADSTOCK_PHOTOS = {
  fender: {
    model: 'Fender Stratocaster',
    file: 'fender-stratocaster.jpg',
    width: 960,
    height: 720,
    author: 'Arjun',
    source: 'https://commons.wikimedia.org/wiki/File:Strat_headstock2.jpg',
    license: 'dominio pubblico',
    licenseUrl: 'https://commons.wikimedia.org/wiki/Commons:Public_domain',
    positions: [[51, 94], [43, 81], [37, 67], [28, 55], [21, 43], [16, 33]],
  },
  gibson: {
    model: 'Gibson Les Paul Standard',
    file: 'gibson-les-paul.jpg',
    width: 720,
    height: 960,
    author: 'Ethan Prater e Clusternote',
    source: 'https://commons.wikimedia.org/wiki/File:Gibson_Custom_50th_Anniversary_1959_Les_Paul_Standard_headstock.jpg',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
    positions: [[16, 66], [16, 48], [16, 31], [83, 31], [83, 48], [83, 66]],
  },
};

function NeckDisplay({ style, strings, states }: {
  style: 'fender' | 'gibson';
  strings: InstrumentString[];
  states: { active: boolean; centered: boolean }[];
}) {
  const photo = HEADSTOCK_PHOTOS[style];
  const hasSixStrings = strings.length === photo.positions.length;
  const markers = strings.map((string, index) => {
    const [left, top] = hasSixStrings ? photo.positions[index] : [];
    const { active, centered } = states[index];
    return (
      <span
        key={index}
        className={`headstock-peg${active ? ' is-active' : ''}${centered ? ' is-centered' : ''}`}
        style={hasSixStrings ? { left: `${left}%`, top: `${top}%` } : undefined}
      >{string.note}{centered && <Check size={12} />}</span>
    );
  });
  return (
    <figure className="neck-figure">
      <div className={`headstock-photo headstock-photo-${style}`}>
        {/* oxlint-disable-next-line nextjs/no-img-element */}
        <img src={`./manici/${photo.file}`} width={photo.width} height={photo.height}
          alt={`Paletta e meccaniche di una ${photo.model}`} />
        {hasSixStrings && <div className="headstock-overlay" aria-hidden="true">{markers}</div>}
      </div>
      {!hasSixStrings && <div className="headstock-notes" aria-hidden="true">{markers}</div>}
      <figcaption>
        <div className="neck-legend">
          <span className="neck-legend-active">Corda rilevata</span>
          <span className="neck-legend-centered">Corda centrata</span>
        </div>
        <small className="headstock-credit">
          <a href={photo.source}>Foto di {photo.author}</a> · <a href={photo.licenseUrl}>{photo.license}</a>
        </small>
      </figcaption>
    </figure>
  );
}

function StrobeDisplay({ cents, hasSignal }: { cents: number; hasSignal: boolean }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const speedRef = useRef(0);
  useEffect(() => {
    speedRef.current = hasSignal && Math.abs(cents) > PRECISION_TOLERANCE_CENTS
      ? Math.sign(cents) * Math.min(210, Math.abs(cents) * 6)
      : 0;
  }, [cents, hasSignal]);
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    let offset = 0;
    let previous = performance.now();
    let frame = requestAnimationFrame(drift);
    function drift(now: number) {
      offset = (offset + speedRef.current * Math.min(0.05, (now - previous) / 1000)) % 35;
      previous = now;
      if (trackRef.current) trackRef.current.style.transform = `translateX(${offset}px)`;
      frame = requestAnimationFrame(drift);
    }
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className="strobe-display">
      <div className="strobe" aria-hidden="true">
        <div ref={trackRef} className={`strobe-track${hasSignal ? ' is-moving' : ''}`} />
      </div>
      <div className="strobe-scale" aria-hidden="true"><span>← Bassa</span><span>Centrata</span><span>Alta →</span></div>
    </div>
  );
}

function PolyphonicDisplay({
  detections,
  isComplete,
  isInTune,
  strings,
}: {
  detections: Array<PolyphonicMeasurement | null>;
  isComplete: boolean;
  isInTune: boolean;
  strings: InstrumentString[];
}) {
  const detectedCount = detections.filter(Boolean).length;
  const heading = isInTune
    ? 'Tutte le corde sono centrate'
    : detectedCount > 0
      ? `${detectedCount} ${detectedCount === 1 ? 'corda rilevata' : 'corde rilevate'}`
      : 'Fai una pennata completa';
  const instruction = isComplete
    ? 'Correggi le corde evidenziate, poi suona di nuovo tutte le corde.'
    : 'Suona insieme tutte le corde aperte, con una pennata uniforme.';

  return (
    <section className="polyphonic-display" aria-live="polite" aria-atomic="true">
      <div className="polyphonic-heading">
        <p>Accordatura polifonica · fuoco ±2 cent</p>
        <h2>{heading}</h2>
        <span>{isInTune ? 'Pronta per suonare' : instruction}</span>
      </div>

      <div className="polyphonic-console">
        <div className="polyphonic-screen">
          <span className="polyphonic-focus-line" aria-hidden="true" />
          <div className="polyphonic-strings" aria-label="Intonazione di tutte le corde">
            {strings.map((string, index) => {
              const detection = detections[index];
              const tone = getPolyphonicTone(detection?.cents);
              const activeLedIndex = detection
                ? getClosestPolyphonicLedIndex(detection.cents)
                : -1;
              const status = getPolyphonicStatus(detection?.cents);

              return (
                <article
                  className={`polyphonic-string tone-${tone}`}
                  key={`${string.note}-${index}`}
                  aria-label={`${string.note}: ${status}`}
                >
                  <div className="polyphonic-led-column" aria-hidden="true">
                    {POLYPHONIC_LED_CENTS.map((ledCents, ledIndex) => (
                      <span
                        className={`polyphonic-led-segment${ledIndex === activeLedIndex ? ' is-active' : ''}${ledCents === 0 ? ' is-focus' : ''}`}
                        key={ledCents}
                      />
                    ))}
                  </div>
                  <strong>{string.note}</strong>
                  <output>
                    {detection ? `${formatSigned(detection.cents)} c` : '—'}
                  </output>
                  <small>{status}</small>
                </article>
              );
            })}
          </div>
        </div>
      </div>

      <p className="polyphonic-tip">
        In modalità Auto basta suonare una sola corda per tornare all’ago di precisione.
      </p>
    </section>
  );
}

function getPolyphonicTone(cents: number | undefined) {
  if (cents === undefined) return 'idle' as const;
  if (Math.abs(cents) <= POLYPHONIC_TOLERANCE_CENTS) return 'perfect' as const;
  return cents < 0 ? 'flat' as const : 'sharp' as const;
}

function getPolyphonicStatus(cents: number | undefined) {
  if (cents === undefined) return 'Non rilevata';
  if (Math.abs(cents) <= POLYPHONIC_TOLERANCE_CENTS) return 'Centrata';
  return cents < 0 ? 'Bassa · tendi' : 'Alta · allenta';
}

/**
 * Associa lo scostamento alla coppia di LED più vicina senza ridurre la precisione
 * della misura mostrata. La saturazione agli estremi evita salti fuori dal display.
 */
function getClosestPolyphonicLedIndex(cents: number) {
  return POLYPHONIC_LED_CENTS.reduce((closestIndex, ledCents, index) => {
    const currentDistance = Math.abs(cents - POLYPHONIC_LED_CENTS[closestIndex]);
    return Math.abs(cents - ledCents) < currentDistance ? index : closestIndex;
  }, 0);
}

function Metric({
  label,
  tone,
  unit,
  value,
}: {
  label: string;
  tone?: 'idle' | 'flat' | 'sharp' | 'perfect';
  unit: string;
  value: string;
}) {
  return (
    <div className={`metric${tone ? ` tone-${tone}` : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{unit}</small>
    </div>
  );
}

function getTuningStatus({
  cents,
  hasSignal,
  isInTune,
}: {
  cents: number;
  hasSignal: boolean;
  isInTune: boolean;
}) {
  if (!hasSignal) return { label: 'Pronto quando lo sei', tone: 'idle' as const };
  if (isInTune) return { label: 'Intonazione centrata', tone: 'perfect' as const };
  if (cents < 0) return { label: 'Alza leggermente', tone: 'flat' as const };
  return { label: 'Abbassa leggermente', tone: 'sharp' as const };
}

function formatSigned(value: number) {
  const rounded = Math.round(value * 10) / 10;
  return rounded > 0 ? `+${rounded.toFixed(1)}` : rounded.toFixed(1);
}

/** Riproduce un riferimento breve con inviluppo morbido per evitare click udibili. */
function playReferenceTone(frequency: number) {
  const AudioContextClass = window.AudioContext;
  if (!AudioContextClass) return;

  const context = new AudioContextClass({ latencyHint: 'interactive' });
  const masterGain = context.createGain();
  const fundamental = context.createOscillator();
  const overtone = context.createOscillator();
  const now = context.currentTime;

  fundamental.type = 'sine';
  fundamental.frequency.value = frequency;
  overtone.type = 'triangle';
  overtone.frequency.value = frequency * 2;

  const overtoneGain = context.createGain();
  overtoneGain.gain.value = 0.14;
  fundamental.connect(masterGain);
  overtone.connect(overtoneGain).connect(masterGain);
  masterGain.connect(context.destination);
  masterGain.gain.setValueAtTime(0.0001, now);
  masterGain.gain.exponentialRampToValueAtTime(0.18, now + 0.035);
  masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);

  fundamental.start(now);
  overtone.start(now);
  fundamental.stop(now + 1.4);
  overtone.stop(now + 1.4);
  overtone.onended = () => void context.close();
}

function toggleFullscreen() {
  if (document.fullscreenElement) {
    void document.exitFullscreen();
  } else {
    void document.documentElement.requestFullscreen();
  }
}
