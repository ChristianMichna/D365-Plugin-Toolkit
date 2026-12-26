using System;
using System.Collections;
using System.ComponentModel;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Client;

[assembly: ProxyTypesAssembly]

namespace Contoso.Sales
{
    /// <summary>A table the way the generator of Microsoft writes it.</summary>
    [EntityLogicalName("account")]
    public class Account : Entity, INotifyPropertyChanged
    {
        public Account() : base("account") { }

        public event PropertyChangedEventHandler PropertyChanged;

        [AttributeLogicalName("accountid")]
        public override Guid Id
        {
            get
            {
                return base.Id;
            }
            set
            {
                base.Id = value;
                OnPropertyChanged("AccountId");
            }
        }

        [AttributeLogicalName("name")]
        public string Name
        {
            get
            {
                return GetAttributeValue<string>("name");
            }
            set
            {
                SetAttributeValue("name", value);
                OnPropertyChanged("Name");
            }
        }

        void OnPropertyChanged(string name)
        {
            if (PropertyChanged != null) PropertyChanged(this, new PropertyChangedEventArgs(name));
        }
    }

    public class LimitExceeded : Exception
    {
        readonly int limit;

        public LimitExceeded(int limit) { this.limit = limit; }

        public override string Message
        {
            get
            {
                var text = "More than " + limit;
                return text;
            }
        }
    }

    public interface IPriced
    {
        decimal Total(in decimal amount);
    }

    public class Priced : IPriced
    {
        public virtual decimal Total(in decimal amount)
        {
            var total = amount * 2;
            return total;
        }
    }

    /// <summary>A list that counts how often somebody asks it.</summary>
    public class Basket : ICollection
    {
        readonly int[] items = { 1, 2, 3 };
        int asked;

        public int Asked => asked;

        public int Count
        {
            get
            {
                asked++;
                return items.Length;
            }
        }

        public object SyncRoot => this;
        public bool IsSynchronized => false;
        public void CopyTo(Array array, int index) => items.CopyTo(array, index);

        public IEnumerator GetEnumerator()
        {
            asked++;
            return items.GetEnumerator();
        }
    }
}
