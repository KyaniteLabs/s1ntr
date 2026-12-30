export class LIRParseError extends Error {
  constructor(
    message: string, public readonly source: string, public readonly line?: number, options?: { cause?: Error },
  ) {
    super(message, options);
    this.name = 'LIRParseError';
  }
}
export class LIRSummaryError extends Error {
  constructor(
    message: string, public readonly tokenIds: number[],
  ) {
    super(message);
    this.name = 'LIRSummaryError';
  }
}
