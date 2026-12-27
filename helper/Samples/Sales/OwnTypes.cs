using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.Serialization;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Client;
using Newtonsoft.Json;
using Newtonsoft.Json.Converters;

[assembly: ProxyTypesAssembly]

namespace Contoso.Sales
{
    /// <summary>A table the way the generator of Microsoft writes it.</summary>
    [DataContract]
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

        /// <summary>The environment does not have it any more.</summary>
        [AttributeLogicalName("ratingx")]
        public int? Rating
        {
            get { return GetAttributeValue<int?>("ratingx"); }
            set { SetAttributeValue("ratingx", value); }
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

    public enum Level { Low, High }

    public class HandledByAttribute : Attribute
    {
        public HandledByAttribute(Type handler) { Handler = handler; }

        public Type Handler { get; }
        public DayOfWeek Day { get; set; }
    }

    /// <summary>The attributes name classes and enums of other files, of the build and of the framework.</summary>
    [HandledBy(typeof(JsonConvert), Day = DayOfWeek.Friday)]
    public class Approval
    {
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string Comment { get; set; }

        [JsonConverter(typeof(StringEnumConverter))]
        public Level Level { get; set; }
    }

    public class LateRule
    {
        /// <summary>What ran, in this order.</summary>
        public static string Order = "";

        public static int Limit() => Late.Limit;

        /// <summary>Its static field fails.</summary>
        class Late
        {
            readonly int unused = 1;
            public static readonly int Limit = Read();

            static int Read()
            {
                return int.Parse("no number" + new Late().unused);
            }
        }
    }

    /// <summary>Its static field gets its value when somebody first asks for it.</summary>
    public class LateOrder
    {
        readonly int own = 1;
        static readonly string Note = Remember();

        static string Remember()
        {
            LateRule.Order += "static,";
            return "x";
        }

        public string Use()
        {
            LateRule.Order += "use" + own + ",";
            return Note;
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
    public class Basket : ICollection, IList<int>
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

        IEnumerator<int> IEnumerable<int>.GetEnumerator()
        {
            asked++;
            return ((IList<int>)items).GetEnumerator();
        }

        public int this[int index] { get => items[index]; set => throw new NotSupportedException(); }
        public bool IsReadOnly => true;
        public int IndexOf(int item) => Array.IndexOf(items, item);
        public bool Contains(int item) => IndexOf(item) >= 0;
        public void CopyTo(int[] array, int index) => items.CopyTo(array, index);
        public void Insert(int index, int item) => throw new NotSupportedException();
        public void RemoveAt(int index) => throw new NotSupportedException();
        public void Add(int item) => throw new NotSupportedException();
        public void Clear() => throw new NotSupportedException();
        public bool Remove(int item) => throw new NotSupportedException();

        public IEnumerator GetEnumerator()
        {
            asked++;
            return items.GetEnumerator();
        }
    }
}
