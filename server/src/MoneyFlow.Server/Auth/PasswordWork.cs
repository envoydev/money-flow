namespace MoneyFlow.Server.Auth;

/// <summary>
/// Computes password hashes away from the requests. One takes about 32 MiB and a tenth of a second, so only a few run
/// at once and many logins wait in line instead of filling the memory.
/// </summary>
internal sealed class PasswordWork : IDisposable
{
    public const int AtOnce = 4;

    /// <summary>A hash of no password, so an unknown user takes as long as a known one.</summary>
    public static readonly string NoPassword =
        $"scrypt$15$8$3${Convert.ToBase64String(new byte[16])}${Convert.ToBase64String(new byte[32])}";

    private readonly SemaphoreSlim _gate = new(AtOnce);

    /// <summary>Hashes a new password.</summary>
    /// <param name="password">The password.</param>
    /// <returns>The text to store.</returns>
    public Task<string> HashAsync(string password) => InTurnAsync(() => PasswordHash.Hash(password, ScryptCost.Owasp));

    /// <summary>Checks a password.</summary>
    /// <param name="stored">The stored text.</param>
    /// <param name="password">The password.</param>
    /// <returns>True when they fit.</returns>
    public Task<bool> VerifyAsync(string stored, string password) =>
        InTurnAsync(() => PasswordHash.Verify(stored, password));

    /// <summary>Runs work when it is its turn.</summary>
    /// <typeparam name="T">What the work answers.</typeparam>
    /// <param name="work">The work.</param>
    /// <returns>Its answer.</returns>
    public async Task<T> InTurnAsync<T>(Func<T> work)
    {
        await _gate.WaitAsync();
        try
        {
            return await Task.Run(work);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <inheritdoc />
    public void Dispose() => _gate.Dispose();
}
