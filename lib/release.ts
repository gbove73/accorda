import packageMetadata from '../package.json';

/** Metadati aggiornati per ogni pubblicazione e mostrati nell'interfaccia. */
export const RELEASE = {
  dateIso: '2026-11-29',
  dateLabel: '29/11/2026',
  version: `v${packageMetadata.version}`,
} as const;
