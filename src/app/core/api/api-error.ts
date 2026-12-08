import { HttpErrorResponse } from '@angular/common/http';
import { Observable, firstValueFrom } from 'rxjs';
import { API_ERROR_CODES, ApiErrorCode } from './api-types';

export type ApiProblemCode = ApiErrorCode | 'network';

export interface ApiProblem {
  code: ApiProblemCode;
  message: string;
}

const PROBLEM_TEXT: Record<ApiProblemCode, string> = {
  validation_failed: 'Some of the entered values are not valid.',
  invalid_credentials: 'The username or password is wrong.',
  unauthenticated: 'Your session has ended. Log in again.',
  csrf_failed: 'The request was rejected. Reload the page and try again.',
  not_found: 'That record no longer exists.',
  conflict: 'That clashes with something already saved.',
  payload_too_large: 'The request is too large.',
  unsupported_media_type: 'The request could not be sent.',
  rate_limited: 'Too many attempts. Wait a minute and try again.',
  internal: 'Something went wrong on the server. Try again later.',
  network: 'The server cannot be reached. Check the connection and try again.',
};

export function isApiProblem(value: unknown): value is ApiProblem {
  return (
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    typeof value.code === 'string' &&
    'message' in value &&
    typeof value.message === 'string'
  );
}

export function problemText(code: ApiProblemCode): string {
  return PROBLEM_TEXT[code];
}

function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return API_ERROR_CODES.some((code) => code === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readEnvelope(body: unknown): { code: ApiErrorCode; message: string } | undefined {
  if (!isRecord(body) || !isRecord(body['error'])) return undefined;
  const { code, message } = body['error'];
  if (!isApiErrorCode(code) || typeof message !== 'string') return undefined;
  return { code, message };
}

/** The server's own words for a request it refused, else the fixed text for the code. */
export function problemMessage(problem: ApiProblem): string {
  return problem.code === 'validation_failed' || problem.code === 'conflict'
    ? problem.message
    : problemText(problem.code);
}

export function asApiProblem(error: unknown): ApiProblem {
  return isApiProblem(error) ? error : toApiProblem(error);
}

export function toApiProblem(error: unknown): ApiProblem {
  if (!(error instanceof HttpErrorResponse)) {
    return { code: 'internal', message: problemText('internal') };
  }
  if (error.status === 0) {
    return { code: 'network', message: problemText('network') };
  }
  const envelope = readEnvelope(error.error);
  if (!envelope || envelope.code === 'internal') {
    return { code: 'internal', message: problemText('internal') };
  }
  return envelope;
}

/** Runs one request and turns its failure into an ApiProblem. */
export async function sendApi<T>(request: Observable<T>): Promise<T> {
  try {
    return await firstValueFrom(request);
  } catch (error) {
    throw toApiProblem(error);
  }
}
