using System.Collections.Concurrent;
using MoneyFlow.Server.Auth;

namespace MoneyFlow.Server.Tests.Auth;

public sealed class PasswordWorkTests
{
    [Fact]
    public async Task Run_Four_At_Once_When_Forty_Wait()
    {
        using var work = new PasswordWork();
        using var allIn = new CountdownEvent(PasswordWork.AtOnce);
        var running = 0;
        var seen = new ConcurrentBag<int>();

        await Task.WhenAll(
            Enumerable
                .Range(0, 40)
                .Select(_ =>
                    work.InTurnAsync(() =>
                    {
                        var now = Interlocked.Increment(ref running);
                        seen.Add(now);
                        // The first four meet here, so the gate is proven full, not only never over.
                        if (!allIn.IsSet && !allIn.Signal())
                        {
                            allIn.Wait(TimeSpan.FromSeconds(10));
                        }

                        Interlocked.Decrement(ref running);

                        return now;
                    })
                )
        );

        Assert.Equal(PasswordWork.AtOnce, seen.Max());
    }

    [Fact]
    public async Task Verify_Nothing_When_The_Hash_Is_The_One_Of_No_Password()
    {
        using var work = new PasswordWork();

        Assert.False(await work.VerifyAsync(PasswordWork.NoPassword, string.Empty));
        Assert.StartsWith("scrypt$15$8$3$", PasswordWork.NoPassword, StringComparison.Ordinal);
    }
}
