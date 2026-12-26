using System.Buffers.Text;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Org.BouncyCastle.Crypto.Generators;

namespace MoneyFlow.Server.Auth;

/// <summary>The cost of one scrypt derivation.</summary>
internal readonly record struct ScryptCost(int Log2N, int R, int P)
{
    /// <summary>The parameters that OWASP names for scrypt.</summary>
    public static readonly ScryptCost Owasp = new(15, 8, 3);

    /// <summary>Tells whether a stored cost is one that this server computes.</summary>
    public bool IsAccepted => Log2N is >= 10 and <= 20 && R is >= 1 and <= 16 && P is >= 1 and <= 16;
}

/// <summary>The stored form of a password: `scrypt$log2N$r$p$salt$key`, salt and key in base64.</summary>
internal static class PasswordHash
{
    private const string Scheme = "scrypt";
    private const char Separator = '$';
    private const int PartCount = 6;
    private const int SaltBytes = 16;
    private const int KeyBytes = 32;

    /// <summary>Hashes a password with a new salt.</summary>
    /// <param name="password">The password.</param>
    /// <param name="cost">The cost of the hash.</param>
    /// <returns>The text to store.</returns>
    public static string Hash(string password, ScryptCost cost)
    {
        var salt = RandomNumberGenerator.GetBytes(SaltBytes);
        var key = Derive(password, salt, cost);

        return string.Create(
            CultureInfo.InvariantCulture,
            $"{Scheme}${cost.Log2N}${cost.R}${cost.P}${Convert.ToBase64String(salt)}${Convert.ToBase64String(key)}"
        );
    }

    /// <summary>Checks a password against a stored hash.</summary>
    /// <param name="stored">The stored text.</param>
    /// <param name="password">The password.</param>
    /// <returns>True when they fit; false for another password and for a text that is no hash.</returns>
    public static bool Verify(string stored, string password)
    {
        if (Parse(stored) is not { } parsed)
        {
            return false;
        }

        return CryptographicOperations.FixedTimeEquals(Derive(password, parsed.Salt, parsed.Cost), parsed.Key);
    }

    private static byte[] Derive(string password, byte[] salt, ScryptCost cost) =>
        SCrypt.Generate(Encoding.UTF8.GetBytes(password), salt, 1 << cost.Log2N, cost.R, cost.P, KeyBytes);

    private static ParsedHash? Parse(string stored)
    {
        var parts = stored.Split(Separator);
        if (parts.Length != PartCount || parts[0] != Scheme)
        {
            return null;
        }

        var cost = new ScryptCost(Number(parts[1]), Number(parts[2]), Number(parts[3]));
        var salt = Bytes(parts[4], SaltBytes);
        var key = Bytes(parts[5], KeyBytes);

        return cost.IsAccepted && salt is not null && key is not null ? new ParsedHash(cost, salt, key) : null;
    }

    private static int Number(string text) =>
        int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var number) ? number : 0;

    private static byte[]? Bytes(string text, int length)
    {
        if (!Base64.IsValid(text))
        {
            return null;
        }

        var bytes = Convert.FromBase64String(text);

        return bytes.Length == length ? bytes : null;
    }

    private sealed record ParsedHash(ScryptCost Cost, byte[] Salt, byte[] Key);
}
