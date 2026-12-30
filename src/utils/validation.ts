import { ValidationError } from '../errors/ValidationError.js';
export function validateString(input: unknown, name: string): string {
  if (!input || typeof input !== 'string') {
    throw new ValidationError(`${name} is required and must be a non-empty string`);
  }
  return input;
}
export function validateNonEmptyString(input: unknown, name: string): string {
  if (!input || typeof input !== 'string' || input.trim() === '') {
    throw new ValidationError(`${name} is required and must be a non-empty string`);
  }
  return input;
}
export function validateCode(input: unknown): string {
  if (!input || typeof input !== 'string' || input.trim() === '') { throw new ValidationError('Code is required and must be a non-empty string'); }
  return input;
}
export function validateOutputPath(
  outputPath: unknown, customMessage?: string
): string {
  if (!outputPath || typeof outputPath !== 'string' || outputPath.trim() === '') { throw new ValidationError(customMessage || 'Output path is required and must be a non-empty string'); }
  return outputPath;
}
export function validatePrompt(input: unknown): string {
  if (!input || typeof input !== 'string' || input.trim().length === 0) { throw new ValidationError('Prompt is required and must be a non-empty string'); }
  return input;
}
export function validateOptionalString(
  input: unknown, name: string
): string | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== 'string') {
    throw new ValidationError(`${name} must be a string if provided`);
  }
  return input;
}
export function validateNumber(input: unknown, name: string): number {
  if (typeof input !== 'number' || isNaN(input)) {
    throw new ValidationError(`${name} is required and must be a number`);
  }
  return input;
}
export function validateProjectName(name: unknown): string {
  if (!name || typeof name !== 'string' || name.trim() === '') { throw new ValidationError('Project name is required'); }
  return name;
}
