export { cn } from "cn"

/**
 * `work` over every item, at most `size` at a time, in the items' order. A stop takes nothing new; what is running
 * runs on.
 */
export const inPool = async <T>(
  items: T[],
  size: number,
  work: (item: T) => Promise<void>,
  stopped: () => boolean = () => false,
): Promise<void> => {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (!stopped() && next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
};

/** A percentage handler that passes a line on only when the whole number changes: a line per update floods a log. */
export const percentLines = (
  line: (percent: number) => string,
  emit: (text: string) => void,
): ((percent: number) => void) => {
  let last = -1;
  return (percent) => {
    const whole = Math.floor(percent);
    if (whole === last) return;
    last = whole;
    emit(line(whole));
  };
};

/**
 * The names, each different from the ones before it: a repeat gets a number, `intro`, `intro 2`. Case does not tell
 * two apart, since it does not on Windows and macOS disks.
 */
export const uniqueNames = (names: string[]): string[] => {
  const taken = new Set(names.map((name) => name.toLowerCase()));
  const used = new Set<string>();
  return names.map((name) => {
    let unique = name;
    for (let n = 2; used.has(unique.toLowerCase()) || (unique !== name && taken.has(unique.toLowerCase())); n += 1) {
      unique = `${name} ${n}`;
    }
    used.add(unique.toLowerCase());
    return unique;
  });
};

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
