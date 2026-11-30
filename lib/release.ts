import packageMetadata from '../package.json';

/** Metadati aggiornati per ogni pubblicazione e mostrati nell'interfaccia. */
export const RELEASE = {
  dateIso: '2026-11-30',
  dateLabel: '30/11/2026',
  version: `v${packageMetadata.version}`,
} as const;
