[assembly: System.Runtime.CompilerServices.InternalsVisibleTo("Contoso.Sales, PublicKey=0024000004800000140100000602000000240000525341310008000001000100cb24bd98943261f03cf5a080bdef727e8d8336d4d879c649ab672b0eb2277e78a24c4d4d395f50cbdaf239d43f6a824a8c2f01554ee5102f274336e9cc4e4358087c78589df6195e90cbdd1db440fe90006589d06e740bd2a0a3de73184606fe058ea312722ccc268ccf0430abf26d61b49145e28c8f8bf033d9b48109848578953ea3607277c999abba118ab7276bb546aea4480755c518b1416412fe064aaa761eec54f3e5955fb6d687348e04bc50a1f71f6cabf033bb6ad1dfed2de59f86e7daecc95967ebe5e3efbe4b2d6cae97db38e23de90472291b242fcd65e48f9324358e9c180ddd6bfb04af305eed1491b05ae63dbd51f702d080265fc42149dc")]

namespace Contoso.Pricing
{
    /// <summary>Only for the signed Contoso.Sales, which has to stay who it is when it is recorded.</summary>
    static class Friends
    {
        internal const decimal Rate = 0.25m;

        internal static decimal Price(decimal amount) => amount - amount * Rate;
    }
}
