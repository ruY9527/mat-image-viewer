/** Shared reader error keeps the historical MAT-specific export/API intact. */
export class MatReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MatReadError';
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
