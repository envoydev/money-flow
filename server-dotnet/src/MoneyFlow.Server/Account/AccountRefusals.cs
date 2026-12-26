using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Account;

/// <summary>The refusals that the email and the forgotten password share.</summary>
internal static class AccountRefusals
{
    public static ApiError EmailNotSetUp() => ApiError.Clash(Reason.EmailNotSetUp, "Email is not set up.");

    public static ApiError LinkInvalid() => ApiError.Invalid(Reason.LinkInvalid, "This link does not work any more.");
}
