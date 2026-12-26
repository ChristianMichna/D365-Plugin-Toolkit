namespace Contoso.Pricing
{
    public enum Rounding : byte { None, Up }

    public static class Discount
    {
        public static decimal For(decimal amount) => amount > 1000 ? 0.1m : 0m;
    }
}
