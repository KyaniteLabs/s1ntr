export class PromiseDetector {
  private static readonly PROMISE_STRING = '<promise>COMPLETE</promise>';
  static detect(output: string): boolean {
    if (typeof output !== 'string') { return false; }
    return output.includes(this.PROMISE_STRING);
  }
}