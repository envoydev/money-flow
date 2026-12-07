import { HttpErrorResponse } from '@angular/common/http';
import { ApiErrorCode } from './api-types';
import { asApiProblem, problemText, toApiProblem } from './api-error';

function envelope(status: number, code: string, message = 'server text'): HttpErrorResponse {
  return new HttpErrorResponse({ status, error: { error: { code, message } } });
}

describe('toApiProblem', () => {
  const codes: [ApiErrorCode, number][] = [
    ['validation_failed', 400],
    ['invalid_credentials', 401],
    ['unauthenticated', 401],
    ['csrf_failed', 403],
    ['not_found', 404],
    ['payload_too_large', 413],
    ['unsupported_media_type', 415],
    ['rate_limited', 429],
  ];

  it.each(codes)('keeps the server code %s with its message', (code, status) => {
    expect(toApiProblem(envelope(status, code, 'from server'))).toEqual({
      code,
      message: 'from server',
    });
  });

  it('keeps a 409 conflict with its message', () => {
    expect(toApiProblem(envelope(409, 'conflict', 'm'))).toEqual({
      code: 'conflict',
      message: 'm',
    });
  });

  it('maps internal and hides the raw server message', () => {
    const problem = toApiProblem(envelope(500, 'internal', 'stack trace here'));
    expect(problem.code).toBe('internal');
    expect(problem.message).toBe(problemText('internal'));
  });

  it('maps status 0 to network', () => {
    const problem = toApiProblem(
      new HttpErrorResponse({ status: 0, error: new ProgressEvent('error') }),
    );
    expect(problem).toEqual({ code: 'network', message: problemText('network') });
  });

  it('maps a body that is not the envelope to internal', () => {
    const problem = toApiProblem(new HttpErrorResponse({ status: 502, error: '<html>Bad</html>' }));
    expect(problem).toEqual({ code: 'internal', message: problemText('internal') });
  });

  it('maps an unknown code to internal', () => {
    expect(toApiProblem(envelope(418, 'teapot', 'x')).code).toBe('internal');
  });

  it('maps a non-http error to internal', () => {
    expect(toApiProblem(new Error('boom')).code).toBe('internal');
  });
});

describe('asApiProblem', () => {
  it('passes an ApiProblem through unchanged', () => {
    const problem = { code: 'not_found' as const, message: 'gone' };
    expect(asApiProblem(problem)).toBe(problem);
  });

  it('converts an http error through toApiProblem', () => {
    expect(asApiProblem(new HttpErrorResponse({ status: 0 })).code).toBe('network');
  });

  it('maps anything else to internal', () => {
    expect(asApiProblem(new Error('boom'))).toEqual({
      code: 'internal',
      message: problemText('internal'),
    });
  });
});

describe('problemText', () => {
  it('has text for every code', () => {
    const all: (ApiErrorCode | 'network')[] = [
      'validation_failed',
      'invalid_credentials',
      'unauthenticated',
      'csrf_failed',
      'not_found',
      'payload_too_large',
      'unsupported_media_type',
      'rate_limited',
      'internal',
      'network',
    ];
    for (const code of all) {
      expect(problemText(code).length).toBeGreaterThan(0);
    }
  });

  it('asks to log in again when the session has ended', () => {
    expect(problemText('unauthenticated')).toBe('Your session has ended. Log in again.');
  });
});
