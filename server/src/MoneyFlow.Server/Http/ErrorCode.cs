namespace MoneyFlow.Server.Http;

/// <summary>What kind of error an answer is; sent in snake case as `code`.</summary>
internal enum ErrorCode
{
    ValidationFailed,
    InvalidCredentials,
    Unauthenticated,
    CsrfFailed,
    NotFound,
    Conflict,
    PayloadTooLarge,
    UnsupportedMediaType,
    RateLimited,
    Internal,
}
