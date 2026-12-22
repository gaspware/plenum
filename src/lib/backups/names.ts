/** Only names Plenum wrote itself, so a request can never reach another file. */
export const BACKUP_NAME = /^plenum-\d{8}-\d{6}\.dump$/;

export const backupName = (at: Date) =>
  `plenum-${at.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}.dump`;
