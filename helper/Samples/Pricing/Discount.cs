namespace Contoso.Pricing
{
    public static class Discount
    {
        public static decimal For(decimal amount) => amount > 1000 ? 0.1m : 0m;
    }
}
