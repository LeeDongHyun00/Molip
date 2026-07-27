const CONTROLLED_DATABASE_MESSAGE_PATTERN = /^MOLIP_[A-Z_]+:\s*(.+)$/;

export function controlledDatabaseMessage(
  message: string,
  fallback: string,
): string {
  const match = CONTROLLED_DATABASE_MESSAGE_PATTERN.exec(message);
  if (!match) return fallback;

  const controlled = match[1].trim();
  if (
    !controlled ||
    controlled.length > 240 ||
    /(?:select|insert|update|delete)\s/i.test(controlled)
  ) {
    return fallback;
  }
  return controlled;
}
