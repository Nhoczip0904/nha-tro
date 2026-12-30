namespace NhaTro.Data;

/// <summary>A landlord. Id 1 is the first account, made by setup; it is the administrator.</summary>
public class User
{
    public int Id { get; set; }
    /// <summary>Null for an account that signed up with an email.</summary>
    public string? Username { get; set; }
    public string? Email { get; set; }
    public string? FullName { get; set; }
    public string? Phone { get; set; }
    /// <summary>"unconfirmed", "pending", "active" or "locked"; only active gets in.</summary>
    public required string Status { get; set; }
    public bool IsAdmin { get; set; }
    public DateTime CreatedAt { get; set; }
    public string PasswordHash { get; set; } = "";
    /// <summary>Carried by every sign-in cookie; a new one signs all of them out.</summary>
    public string SecurityStamp { get; set; } = "";
}

/// <summary>A boarding house. Rooms, fee items and prices belong to one; tenants and invoices follow their room.</summary>
public class Branch
{
    public int Id { get; set; }
    /// <summary>Null only on rows from before the first account existed; setup takes them.</summary>
    public int? OwnerId { get; set; }
    public required string Name { get; set; }
    public string? Address { get; set; }
    public int Position { get; set; }
    /// <summary>Map pin: both set or both null.</summary>
    public double? Latitude { get; set; }
    public double? Longitude { get; set; }
    /// <summary>A colour name, not a code: the web maps it to light and dark shades.</summary>
    public string Color { get; set; } = "cyan";

    /// <summary>In picking order; ck_branches_color lists the same names.</summary>
    public static readonly string[] Colors = ["cyan", "mint", "sky", "lavender", "pink", "sand", "gray"];
}

public class Room
{
    public int Id { get; set; }
    public int BranchId { get; set; }
    public required string Name { get; set; }
    /// <summary>0 is the ground floor ("Trệt").</summary>
    public int Floor { get; set; }
    public long MonthlyRent { get; set; }
    public int InitialElectric { get; set; }
    public int InitialWater { get; set; }
    /// <summary>The room's own way and price for water. Both null: as its branch.</summary>
    public string? WaterMode { get; set; }
    public long? WaterPrice { get; set; }
    /// <summary>What the meter showed when the room went back to it. Counts only while the room's newest invoice is not by the meter.</summary>
    public int? WaterStart { get; set; }
    public bool IsActive { get; set; } = true;
    /// <summary>The present tenancy's contract; cleared when the last person leaves.</summary>
    public DateOnly? ContractFrom { get; set; }
    public DateOnly? ContractTo { get; set; }
    public List<RoomFee> Fees { get; set; } = [];
    public List<Tenant> Tenants { get; set; } = [];
    /// <summary>As <see cref="Reading.Version"/>: an edit carries the one its form was opened with.</summary>
    public uint Version { get; set; }
}

/// <summary>A person who rents or rented. Without a room the record is kept for lookup. A room with people has exactly one main.</summary>
public class Tenant
{
    public int Id { get; set; }
    /// <summary>As <see cref="Branch.OwnerId"/>: a person can have no room, so the owner is on the record itself.</summary>
    public int? OwnerId { get; set; }
    public required string Name { get; set; }
    public string? Phone { get; set; }
    /// <summary>Digits only: 12 (CCCD) or 9 (old CMND). Never leaves the tenants API.</summary>
    public string? IdNumber { get; set; }
    public int? RoomId { get; set; }
    public Room? Room { get; set; }
    /// <summary>The person the invoice is made out to.</summary>
    public bool IsMain { get; set; }
    /// <summary>As <see cref="Reading.Version"/>: an edit carries the one its form was opened with.</summary>
    public uint Version { get; set; }
}

/// <summary>One time a person lived in a room. Dates are null when not remembered; IsOpen says they still live there.</summary>
public class Stay
{
    public int Id { get; set; }
    public int RoomId { get; set; }
    public Room Room { get; set; } = null!;
    /// <summary>Null once the person's record is deleted; the name below stays.</summary>
    public int? TenantId { get; set; }
    public Tenant? Tenant { get; set; }
    public required string TenantName { get; set; }
    public DateOnly? MovedIn { get; set; }
    public DateOnly? MovedOut { get; set; }
    public bool IsOpen { get; set; }
}

/// <summary>The ways water is billed: by the meter, per person, a fixed sum per room, or not at all (part of the rent).</summary>
public static class Water
{
    public const string Meter = "meter", Person = "person", Room = "room", None = "none";
    public static readonly string[] Modes = [Meter, Person, Room, None];
    public const int MaxPeople = 99;
}

/// <summary>One row per branch; Id equals BranchId.</summary>
public class Settings
{
    public int Id { get; set; }
    public int BranchId { get; set; }
    public long ElectricPrice { get; set; }
    /// <summary>One of <see cref="Water.Modes"/>; WaterPrice is per m³, per person or per room by it, and 0 for none.</summary>
    public string WaterMode { get; set; } = Water.Meter;
    public long WaterPrice { get; set; }
    public string? BankBin { get; set; }
    public string? AccountNo { get; set; }
    public string? AccountName { get; set; }
}

/// <summary>A charge every room can have each month, such as wifi or parking.</summary>
public class FeeItem
{
    public int Id { get; set; }
    public int BranchId { get; set; }
    public required string Name { get; set; }
    public long Amount { get; set; }
}

/// <summary>The row exists while the charge is on for the room. A null amount follows the charge's own amount.</summary>
public class RoomFee
{
    public int RoomId { get; set; }
    public int FeeItemId { get; set; }
    public FeeItem FeeItem { get; set; } = null!;
    public long? Amount { get; set; }
}

/// <summary>Prices, rent and tenant are copied at creation so later changes never alter old months.</summary>
public class Invoice
{
    public int Id { get; set; }
    public int RoomId { get; set; }
    public Room Room { get; set; } = null!;
    /// <summary>Always the first day of the month.</summary>
    public DateOnly Month { get; set; }
    /// <summary>The name printed on it; an invoice still owed follows a correction of the person's name.</summary>
    public required string TenantName { get; set; }
    /// <summary>Whose it is. Null when the record was deleted, or for old rows where it could not be told.</summary>
    public int? TenantId { get; set; }
    public long Rent { get; set; }
    public int OldElectric { get; set; }
    public int NewElectric { get; set; }
    public long ElectricPrice { get; set; }
    public int OldWater { get; set; }
    /// <summary>Equal to OldWater unless WaterMode is meter.</summary>
    public int NewWater { get; set; }
    public string WaterMode { get; set; } = Water.Meter;
    public long WaterPrice { get; set; }
    /// <summary>How many were billed; only with WaterMode person.</summary>
    public int? WaterPeople { get; set; }
    /// <summary>The water line when no meter counts it, already for the billed days; 0 by the meter.</summary>
    public long WaterFixed { get; set; }
    /// <summary>What was added (or, negative, taken off) to bring Total to a whole 1,000. Null on invoices from before this rule: their
    /// lines were rounded one by one, and their total is never rounded again.</summary>
    public long? Rounding { get; set; }
    public long Total { get; set; }
    /// <summary>Sum of <see cref="Payments"/>; written only by PaymentsEndpoints.Sync, as is PaidAt.</summary>
    public long Paid { get; set; }
    /// <summary>Set while Paid covers Total.</summary>
    public DateTime? PaidAt { get; set; }
    /// <summary>A move-out invoice: bills the stretch up to ToDate.</summary>
    public bool Closing { get; set; }
    /// <summary>Billed days, inside Month. Both null means the whole month.</summary>
    public DateOnly? FromDate { get; set; }
    public DateOnly? ToDate { get; set; }
    /// <summary>When the tenant was sent it (UTC). Cleared when Total changes: what they have is out of date.</summary>
    public DateTime? SentAt { get; set; }
    public List<InvoiceFee> Fees { get; set; } = [];
    public List<Payment> Payments { get; set; } = [];
    /// <summary>The repairs billed by this invoice.</summary>
    public List<Incident> Incidents { get; set; } = [];
    /// <summary>As <see cref="Reading.Version"/>: an edit carries the one its form was opened with.</summary>
    public uint Version { get; set; }
}

/// <summary>A room's meter readings and one-off fees noted down for a month, before any invoice. Month is its first day.
/// TenantId is the main tenant at the time: under another one the row counts as absent.</summary>
public class Reading
{
    public int RoomId { get; set; }
    public DateOnly Month { get; set; }
    public int TenantId { get; set; }
    public int? NewElectric { get; set; }
    public int? NewWater { get; set; }
    public List<ReadingFee> Fees { get; set; } = [];
    /// <summary>PostgreSQL's xmin: new on every write and never reused, so a page holding an older one cannot overwrite the row.</summary>
    public uint Version { get; set; }
}

/// <summary>The power company's bill for a branch and month, to compare with what the rooms were charged.</summary>
public class PowerBill
{
    public int BranchId { get; set; }
    /// <summary>Always the first day of the month.</summary>
    public DateOnly Month { get; set; }
    public int Kwh { get; set; }
    public long Amount { get; set; }
    public uint Version { get; set; }
}

/// <summary>Money the landlord spent, typed in by hand. The power company's bill and repairs are not copied here.</summary>
public class Expense
{
    public int Id { get; set; }
    public int OwnerId { get; set; }
    /// <summary>Null: shared by several branches, so it belongs to none.</summary>
    public int? BranchId { get; set; }
    /// <summary>One of <see cref="Kinds"/>.</summary>
    public required string Kind { get; set; }
    public long Amount { get; set; }
    /// <summary>When it was paid; for a repeating one, that day in its first month.</summary>
    public DateOnly SpentOn { get; set; }
    /// <summary>Counts again every month from SpentOn's through Until's. No rows are made for the later months.</summary>
    public bool Repeats { get; set; }
    /// <summary>First day of the last month it counts in; null while it goes on.</summary>
    public DateOnly? Until { get; set; }
    /// <summary>Rows split from one repeating expense share it.</summary>
    public Guid SeriesId { get; set; } = Guid.NewGuid();
    /// <summary>Made by the form that added it, so a save sent again after a lost answer is kept once.</summary>
    public Guid? BatchId { get; set; }
    /// <summary>The name of an "other" one, so required there.</summary>
    public string? Note { get; set; }
    public uint Version { get; set; }

    /// <summary>ck_expenses_kind lists the same names. No electricity: that is <see cref="PowerBill"/>.</summary>
    public static readonly string[] Kinds = ["rent", "water", "internet", "wage", "repair", "other"];
}

public class ReadingFee
{
    public required string Name { get; set; }
    public long Amount { get; set; }
}

/// <summary>Money received against one invoice. One collection spread over several invoices shares a BatchId.</summary>
public class Payment
{
    public int Id { get; set; }
    public int InvoiceId { get; set; }
    public long Amount { get; set; }
    public DateOnly PaidOn { get; set; }
    /// <summary>"cash", "bank" or "deposit" (taken from the room's deposit).</summary>
    public required string Method { get; set; }
    public Guid BatchId { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>A charge on one invoice: a copy of a monthly charge, or a one-off such as a repair.</summary>
public class InvoiceFee
{
    public int Id { get; set; }
    public int InvoiceId { get; set; }
    public required string Name { get; set; }
    public long Amount { get; set; }
    /// <summary>The repair this line charges, so renaming or splitting the line keeps it billed. No foreign key: a billed repair cannot be deleted.</summary>
    public int? IncidentId { get; set; }
}

/// <summary>Money held for a room. Open until settled: then DebtPart + DamagePart + Refunded is the whole Amount.</summary>
public class Deposit
{
    public int Id { get; set; }
    public int RoomId { get; set; }
    /// <summary>The holder's record, which says whose debt the deposit pays; null once that record is deleted.</summary>
    public int? TenantId { get; set; }
    /// <summary>The holder's name, following corrections while the deposit is open.</summary>
    public required string TenantName { get; set; }
    public long Amount { get; set; }
    public DateOnly ReceivedOn { get; set; }
    public DateOnly? SettledOn { get; set; }
    public long DebtPart { get; set; }
    public long DamagePart { get; set; }
    public string? DamageNote { get; set; }
    public long Refunded { get; set; }
    /// <summary>The batch of the settlement's "deposit" payments, so it can be reopened.</summary>
    public Guid? BatchId { get; set; }
    /// <summary>As <see cref="Reading.Version"/>: an edit carries the one its form was opened with.</summary>
    public uint Version { get; set; }
}

/// <summary>Something that broke in a room. InvoiceId says which invoice billed it.</summary>
public class Incident
{
    public int Id { get; set; }
    public int RoomId { get; set; }
    public required string Title { get; set; }
    public DateOnly ReportedOn { get; set; }
    public DateOnly? FixedOn { get; set; }
    public long Cost { get; set; }
    public bool ChargeTenant { get; set; } = true;
    public int? InvoiceId { get; set; }
}

/// <summary>A code sent by mail, one per account and purpose.</summary>
public class MailCode
{
    public int Id { get; set; }
    public int UserId { get; set; }
    /// <summary>"confirm", "reset" or "email".</summary>
    public required string Purpose { get; set; }
    /// <summary>Where it was sent; it works for this address only.</summary>
    public required string Email { get; set; }
    public required string Hash { get; set; }
    public DateTime ExpiresAt { get; set; }
    /// <summary>Attempts so far; at 5 the code is dead.</summary>
    public int Wrong { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>One mail that went out, kept a day for the limits.</summary>
public class MailLog
{
    public int Id { get; set; }
    /// <summary>The mailbox, as the limits count it: not always the address as typed.</summary>
    public required string Email { get; set; }
    /// <summary>"register", "notice", "reset", "email" or "other".</summary>
    public required string Kind { get; set; }
    public DateTime SentAt { get; set; }
}

/// <summary>Guesses at an account's codes of one purpose in the day from Since, whatever codes it was sent.</summary>
public class CodeGuess
{
    public int UserId { get; set; }
    public required string Purpose { get; set; }
    public DateTime Since { get; set; }
    public int Count { get; set; }
}
