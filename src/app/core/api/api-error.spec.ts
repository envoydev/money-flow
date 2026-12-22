import { HttpErrorResponse } from '@angular/common/http';
import { ApiErrorCode } from './api-types';
import { CORE_MESSAGES } from '../core.messages';
import { asApiProblem, problemMessage, problemText, toApiProblem } from './api-error';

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

describe('reasons', () => {
  const UK = CORE_MESSAGES.uk;

  function refusal(status: number, error: object): HttpErrorResponse {
    return new HttpErrorResponse({ status, error: { error } });
  }

  it('keeps a known reason and its number params', () => {
    const problem = toApiProblem(
      refusal(400, {
        code: 'validation_failed',
        message: 'm',
        reason: 'name_too_long',
        params: { max: 60 },
      }),
    );

    expect(problem).toEqual({
      code: 'validation_failed',
      message: 'm',
      reason: 'name_too_long',
      params: { max: 60 },
    });
    expect(problemMessage(problem)).toBe('At most 60 characters.');
    expect(problemMessage(problem, UK)).toBe('Не більше 60 символів.');
  });

  it('tells how long a note may be, not a name', () => {
    const problem = toApiProblem(
      refusal(400, {
        code: 'validation_failed',
        message: 'server words',
        reason: 'note_too_long',
        params: { max: 500 },
      }),
    );

    expect(problemMessage(problem)).toBe('The note takes at most 500 characters.');
    expect(problemMessage(problem, UK)).toBe('Нотатка може мати не більше 500 символів.');
  });

  it('reads a reason in Ukrainian', () => {
    const problem = toApiProblem(
      refusal(409, { code: 'conflict', message: 'server words', reason: 'cell_has_record' }),
    );

    expect(problemMessage(problem, UK)).toBe(
      'З цієї клітинки вже створено запис; спочатку видаліть його.',
    );
  });

  it('drops an unknown reason and params that are not numbers', () => {
    const problem = toApiProblem(
      refusal(400, {
        code: 'validation_failed',
        message: 'server words',
        reason: 'made_up',
        params: { max: '<b>' },
      }),
    );

    expect(problem).toEqual({ code: 'validation_failed', message: 'server words' });
    expect(problemMessage(problem)).toBe('server words');
  });

  it('keeps the reason but not params that are not numbers', () => {
    const problem = toApiProblem(
      refusal(400, {
        code: 'validation_failed',
        message: 'm',
        reason: 'name_too_long',
        params: { max: '<b>' },
      }),
    );

    expect(problem).toEqual({ code: 'validation_failed', message: 'm', reason: 'name_too_long' });
  });

  it("shows a reason-less conflict's server words and a not_found's own text", () => {
    expect(problemMessage({ code: 'conflict', message: 'server words' })).toBe('server words');
    expect(problemMessage({ code: 'not_found', message: 'server words' }, UK)).toBe(
      'Цього запису вже немає.',
    );
  });

  it('reads a code text in Ukrainian', () => {
    expect(problemText('network', UK)).toBe(
      'Сервер недоступний. Перевірте зʼєднання й спробуйте ще раз.',
    );
  });
});
