import { HttpErrorResponse } from '@angular/common/http';
import { Observable, firstValueFrom } from 'rxjs';
import { CORE_EN, type CoreMessages } from '../core.messages';
import { API_ERROR_CODES, API_REASONS, ApiErrorCode, type ApiReason } from './api-types';

export type ApiProblemCode = ApiErrorCode | 'network';

export interface ApiProblem {
  code: ApiProblemCode;
  message: string;
  reason?: ApiReason;
  params?: Readonly<Record<string, number>>;
}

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

export function problemText(code: ApiProblemCode, m: CoreMessages = CORE_EN): string {
  return m.problems[code];
}

function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return API_ERROR_CODES.some((code) => code === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isReason(value: unknown): value is ApiReason {
  return API_REASONS.some((reason) => reason === value);
}

function isNumberParams(value: unknown): value is Readonly<Record<string, number>> {
  return isRecord(value) && Object.values(value).every((v) => typeof v === 'number' && isFinite(v));
}

/** The envelope is network input: an unknown reason or a non-number param is dropped. */
function readEnvelope(body: unknown): (ApiProblem & { code: ApiErrorCode }) | undefined {
  if (!isRecord(body) || !isRecord(body['error'])) return undefined;
  const { code, message, reason, params } = body['error'];
  if (!isApiErrorCode(code) || typeof message !== 'string') return undefined;
  if (!isReason(reason)) return { code, message };
  return isNumberParams(params) ? { code, message, reason, params } : { code, message, reason };
}

function withParams(text: string, params: Readonly<Record<string, number>> = {}): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}

/**
 * The text for the refusal's reason; without one, the server's own words for a refused input,
 * else the fixed text for the code.
 */
export function problemMessage(problem: ApiProblem, m: CoreMessages = CORE_EN): string {
  if (problem.reason !== undefined) return withParams(m.reasons[problem.reason], problem.params);
  return problem.code === 'validation_failed' || problem.code === 'conflict'
    ? problem.message
    : problemText(problem.code, m);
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
