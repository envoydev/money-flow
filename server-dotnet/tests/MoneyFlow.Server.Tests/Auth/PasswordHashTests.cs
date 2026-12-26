using MoneyFlow.Server.Auth;

namespace MoneyFlow.Server.Tests.Auth;

public sealed class PasswordHashTests
{
    private const string Password = "correct horse battery";

    private static readonly ScryptCost Cheap = new(10, 8, 1);

    [Theory]
    [InlineData("scrypt$15$8$3$AAECAwQFBgcICQoLDA0ODw==$BUS/jY3RXIlNUfVFibrXS1m+ZtyDS56ksoZ2SgSjUlQ=", Password)]
    [InlineData(
        "scrypt$15$8$3$AAECAwQFBgcICQoLDA0ODw==$VRZ33Ygc5PC2fCsvWJUf2YyWi8ctCZYHCh8KeqGSSZU=",
        "пароль їжака 😀"
    )]
    [InlineData("scrypt$10$8$1$AAECAwQFBgcICQoLDA0ODw==$hKGWL22WtdGfIbxEPAZ06BS2bWyYKuZIKvypfAlYOWk=", Password)]
    [InlineData("scrypt$11$4$2$AAECAwQFBgcICQoLDA0ODw==$S7WKfE/1PLE44RBzjYaFrTBrEnRB7IMFS3yzc4KkiRk=", Password)]
    public void Accept_The_Password_When_The_Server_Before_Hashed_It(string stored, string password)
    {
        Assert.True(PasswordHash.Verify(stored, password));
        Assert.False(PasswordHash.Verify(stored, password + "z"));
    }

    [Fact]
    public void Accept_Only_The_Password_When_It_Hashed_It()
    {
        var stored = PasswordHash.Hash(Password, Cheap);

        Assert.True(PasswordHash.Verify(stored, Password));
        Assert.False(PasswordHash.Verify(stored, "correct horse batterz"));
    }

    [Fact]
    public void Salt_Each_Hash_When_The_Password_Is_The_Same() =>
        Assert.NotEqual(PasswordHash.Hash(Password, Cheap), PasswordHash.Hash(Password, Cheap));

    [Fact]
    public void Name_The_Owasp_Cost_When_It_Is_The_Cost() =>
        Assert.StartsWith("scrypt$15$8$3$", PasswordHash.Hash(Password, ScryptCost.Owasp), StringComparison.Ordinal);

    [Theory]
    [InlineData("")]
    [InlineData("plain")]
    [InlineData("scrypt$15$8$3$onlysalt")]
    [InlineData("scrypt$40$8$3$c2FsdA==$aGFzaA==")]
    [InlineData("scrypt$15$8$3$c2FsdA==$aGFzaA==")]
    [InlineData("scrypt$15$8$99$AAECAwQFBgcICQoLDA0ODw==$AAECAwQFBgcICQoLDA0ODwABAgMEBQYHCAkKCwwNDg8=")]
    [InlineData("bcrypt$x")]
    public void Refuse_Without_An_Error_When_The_Stored_Text_Is_No_Hash(string stored) =>
        Assert.False(PasswordHash.Verify(stored, "anything at all"));
}
