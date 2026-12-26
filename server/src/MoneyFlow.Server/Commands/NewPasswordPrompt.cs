using System.Text;
using MoneyFlow.Server.Auth;

namespace MoneyFlow.Server.Commands;

/// <summary>Asks for a new password on a terminal.</summary>
internal static class NewPasswordPrompt
{
    private const char Interrupt = '\u0003';
    private const char Delete = '\u007F';

    /// <summary>Runs a command that asks for a password, which only a terminal can give.</summary>
    /// <param name="name">The name of the command.</param>
    /// <param name="command">The command; its last argument asks one question.</param>
    /// <returns>The exit code.</returns>
    public static async Task<int> UseAsync(string name, Func<CommandTools, Func<string, string>, Task<int>> command)
    {
        if (Console.IsInputRedirected)
        {
            await Console.Error.WriteLineAsync($"{name} needs a terminal for the password prompt");

            return 1;
        }

        return await CommandTools.UseAsync("nothing changed", async tools =>
        {
            try
            {
                return await command(tools, AskHidden);
            }
#pragma warning disable CA1031 // Whatever stops the command is named on the terminal and becomes the exit code.
            catch (Exception error)
#pragma warning restore CA1031
            {
                tools.Err($"{name} failed: {CommandError.Label(error)}");

                return 1;
            }
        });
    }

    /// <summary>Asks for a password twice.</summary>
    /// <param name="tools">Where a refusal goes.</param>
    /// <param name="ask">Asks one question.</param>
    /// <returns>The password; null after it has said why the password is refused.</returns>
    public static string? AskTwice(CommandTools tools, Func<string, string> ask)
    {
        var password = ask("Password: ");
        var again = ask("Password again: ");
        var refusal = password.Length switch
        {
            < Credentials.MinPassword => $"password must be at least {Credentials.MinPassword} characters",
            > Credentials.MaxPassword => $"password must be at most {Credentials.MaxPassword} characters",
            _ => password == again ? null : "passwords do not match",
        };
        if (refusal is null)
        {
            return password;
        }

        tools.Err(refusal);

        return null;
    }

    private static string AskHidden(string question)
    {
        Console.Out.Write(question);
        Console.TreatControlCAsInput = true;
        try
        {
            return ReadHidden();
        }
        finally
        {
            Console.TreatControlCAsInput = false;
            Console.Out.WriteLine();
        }
    }

    private static string ReadHidden()
    {
        var typed = new StringBuilder();
        while (true)
        {
            var key = Console.ReadKey(intercept: true).KeyChar;
            switch (key)
            {
                case '\r' or '\n':
                {
                    return typed.ToString();
                }

                case Interrupt:
                {
                    throw new OperationCanceledException("cancelled");
                }

                case Delete
                or '\b':
                {
                    typed.Length = Math.Max(0, typed.Length - 1);
                    break;
                }

                case '\0':
                {
                    break;
                }

                default:
                {
                    typed.Append(key);
                    break;
                }
            }
        }
    }
}
