type SaveResult = { error: { message: string } | null };
type Undo = () => PromiseLike<unknown>;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function allOrNothing<T>(work: (onFailure: (undo: Undo) => void) => Promise<T>): Promise<T> {
  const undos: Undo[] = [];
  try {
    return await work((undo) => undos.push(undo));
  } catch (cause) {
    const failures = await runAll(undos.reverse());
    if (!failures.length) throw cause;
    throw new Error(
      `${messageOf(cause)}. Pembatalan tidak lengkap (${failures.join("; ")}). Periksa data sebelum mencoba lagi.`,
      { cause },
    );
  }
}

async function runAll(undos: Undo[]): Promise<string[]> {
  const failures: string[] = [];
  for (const undo of undos) {
    try {
      const error = ((await undo()) as Partial<SaveResult> | undefined)?.error;
      if (error) failures.push(error.message);
    } catch (e) {
      failures.push(messageOf(e));
    }
  }
  return failures;
}

export function assertSaved(res: SaveResult) {
  if (res.error) throw new Error(res.error.message);
}
