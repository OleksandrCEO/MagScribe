export { cn } from "cn"

/** An error's own message, or whatever was thrown as text. */
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The words of an error, for the person. A rejection from main arrives wrapped in Electron's «Error invoking remote
 * method '…': Error: »; the words after it are already written for them.
 */
export const errorText = (error: unknown): string =>
  messageOf(error).replace(
    /^Error invoking remote method '[^']+': (\w*Error: )?/,
    '',
  );
