using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace NhaTro.Data;

public class AppDb(DbContextOptions<AppDb> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();
    public DbSet<Branch> Branches => Set<Branch>();
    public DbSet<Room> Rooms => Set<Room>();
    public DbSet<Tenant> Tenants => Set<Tenant>();
    public DbSet<Stay> Stays => Set<Stay>();
    public DbSet<Settings> Settings => Set<Settings>();
    public DbSet<FeeItem> FeeItems => Set<FeeItem>();
    public DbSet<Invoice> Invoices => Set<Invoice>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<Deposit> Deposits => Set<Deposit>();
    public DbSet<Incident> Incidents => Set<Incident>();
    public DbSet<Reading> Readings => Set<Reading>();
    public DbSet<MailCode> MailCodes => Set<MailCode>();
    public DbSet<MailLog> MailLog => Set<MailLog>();
    public DbSet<CodeGuess> CodeGuesses => Set<CodeGuess>();
    public DbSet<PowerBill> PowerBills => Set<PowerBill>();
    public DbSet<Expense> Expenses => Set<Expense>();

    /// <summary>Whose data this context sees, set from the sign-in cookie. 0 matches nobody, so a context nobody set sees nothing.</summary>
    public int OwnerId { get; set; }

    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        var fees = StampOwner();
        if (fees.Length > 0 && FeeItems.Count(f => fees.Contains(f.Id)) != fees.Length) throw MissingRow();
        return base.SaveChanges(acceptAllChangesOnSuccess);
    }

    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken ct = default)
    {
        var fees = StampOwner();
        if (fees.Length > 0 && await FeeItems.CountAsync(f => fees.Contains(f.Id), ct) != fees.Length) throw MissingRow();
        return await base.SaveChangesAsync(acceptAllChangesOnSuccess, ct);
    }

    /// <summary>Gives new branches, people and expenses their owner. Returns the charges new room fees point to: those ids come from the
    /// client, and the foreign key alone would accept another owner's.</summary>
    private int[] StampOwner()
    {
        if (OwnerId != 0)
        {
            foreach (var e in ChangeTracker.Entries<Branch>().Where(e => e.State == EntityState.Added)) e.Entity.OwnerId ??= OwnerId;
            foreach (var e in ChangeTracker.Entries<Tenant>().Where(e => e.State == EntityState.Added)) e.Entity.OwnerId ??= OwnerId;
            foreach (var e in ChangeTracker.Entries<Expense>().Where(e => e.State == EntityState.Added)) e.Entity.OwnerId = OwnerId;
        }
        return ChangeTracker.Entries<RoomFee>().Where(e => e.State == EntityState.Added).Select(e => e.Entity.FeeItemId).Distinct().ToArray();
    }

    /// <summary>The same failure as a row that is gone, so callers answer the two alike.</summary>
    private static DbUpdateException MissingRow() => new("Referenced row not found.",
        new PostgresException("foreign key violation", "ERROR", "ERROR", PostgresErrorCodes.ForeignKeyViolation));

    protected override void OnModelCreating(ModelBuilder b)
    {
        // Every table but users and the mail ones (read before anyone is signed in) shows only the owner's rows. Branch, Tenant and Expense carry the owner; the rest follow their room or branch.
        // Raw SQL is not filtered: give it only ids that came through here.
        b.Entity<Branch>().HasQueryFilter(x => x.OwnerId == OwnerId);
        b.Entity<Tenant>().HasQueryFilter(x => x.OwnerId == OwnerId);
        b.Entity<Expense>().HasQueryFilter(x => x.OwnerId == OwnerId);
        b.Entity<Room>().HasQueryFilter(x => Branches.Any(p => p.Id == x.BranchId));
        b.Entity<Settings>().HasQueryFilter(x => Branches.Any(p => p.Id == x.BranchId));
        b.Entity<FeeItem>().HasQueryFilter(x => Branches.Any(p => p.Id == x.BranchId));
        b.Entity<PowerBill>().HasQueryFilter(x => Branches.Any(p => p.Id == x.BranchId));
        b.Entity<Stay>().HasQueryFilter(x => Rooms.Any(p => p.Id == x.RoomId));
        b.Entity<RoomFee>().HasQueryFilter(x => Rooms.Any(p => p.Id == x.RoomId));
        b.Entity<Invoice>().HasQueryFilter(x => Rooms.Any(p => p.Id == x.RoomId));
        b.Entity<Deposit>().HasQueryFilter(x => Rooms.Any(p => p.Id == x.RoomId));
        b.Entity<Incident>().HasQueryFilter(x => Rooms.Any(p => p.Id == x.RoomId));
        b.Entity<Reading>().HasQueryFilter(x => Rooms.Any(p => p.Id == x.RoomId));
        b.Entity<Payment>().HasQueryFilter(x => Invoices.Any(p => p.Id == x.InvoiceId));
        b.Entity<InvoiceFee>().HasQueryFilter(x => Invoices.Any(p => p.Id == x.InvoiceId));

        b.Entity<User>(e =>
        {
            e.ToTable("users", t => t.HasCheckConstraint("ck_users_status", "\"Status\" IN ('unconfirmed', 'pending', 'active', 'locked')"));
            // Setup inserts Id 1 itself, so of two setups at once only one gets in; everyone else is numbered from 2.
            e.Property(x => x.Id).UseIdentityByDefaultColumn().HasIdentityOptions(startValue: 2);
            e.Property(x => x.Username).HasMaxLength(50);
            e.Property(x => x.Email).HasMaxLength(254);
            e.Property(x => x.FullName).HasMaxLength(100);
            e.Property(x => x.Phone).HasMaxLength(20);
            e.Property(x => x.Status).HasMaxLength(11);
            // The real index is on lower("Email"), hand-written in the migration.
            e.HasIndex(x => x.Email, "IX_users_Email_lower").IsUnique();
            // Likewise on lower("Username").
            e.HasIndex(x => x.Username, "IX_users_Username_lower").IsUnique();
        });
        b.Entity<MailCode>(e =>
        {
            e.ToTable("mail_codes", t => t.HasCheckConstraint("ck_mail_codes_purpose", "\"Purpose\" IN ('confirm', 'reset', 'email')"));
            e.Property(x => x.Purpose).HasMaxLength(7);
            e.Property(x => x.Email).HasMaxLength(254);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => new { x.UserId, x.Purpose }).IsUnique();
        });
        b.Entity<MailLog>(e =>
        {
            e.ToTable("mail_log");
            e.Property(x => x.Email).HasMaxLength(254);
            e.Property(x => x.Kind).HasMaxLength(8);
            e.HasIndex(x => new { x.Email, x.SentAt });
        });
        b.Entity<CodeGuess>(e =>
        {
            e.ToTable("code_guesses");
            e.HasKey(x => new { x.UserId, x.Purpose });
            e.Property(x => x.Purpose).HasMaxLength(7);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<Branch>(e =>
        {
            e.ToTable("branches", t =>
            {
                t.HasCheckConstraint("ck_branches_location",
                    "(\"Latitude\" IS NULL) = (\"Longitude\" IS NULL) AND \"Latitude\" BETWEEN -90 AND 90 AND \"Longitude\" BETWEEN -180 AND 180");
                t.HasCheckConstraint("ck_branches_color", "\"Color\" IN ('cyan', 'mint', 'sky', 'lavender', 'pink', 'sand', 'gray')");
            });
            e.Property(x => x.Name).HasMaxLength(80);
            e.Property(x => x.Address).HasMaxLength(200);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Restrict);
            // The real index is on ("OwnerId", lower("Name")) (hand-written in the migration; EF cannot model expressions): one
            // owner's names differ by more than case. Nulls not distinct: rows from before the first account stay unique too.
            e.HasIndex(x => new { x.OwnerId, x.Name }, "IX_branches_Name_lower").IsUnique().AreNullsDistinct(false);
        });
        b.Entity<Room>(e =>
        {
            e.ToTable("rooms", t => t.HasCheckConstraint("ck_rooms_non_negative",
                "\"MonthlyRent\" >= 0 AND \"InitialElectric\" >= 0 AND \"InitialWater\" >= 0 AND \"Floor\" BETWEEN 0 AND 20"));
            e.Property(x => x.Name).HasMaxLength(50);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => new { x.BranchId, x.Name }).IsUnique();
        });
        b.Entity<Room>().ToTable(t => t.HasCheckConstraint("ck_rooms_water",
            "(\"WaterMode\" IS NULL) = (\"WaterPrice\" IS NULL) AND \"WaterMode\" IN ('meter', 'person', 'room', 'none')" +
            " AND \"WaterPrice\" >= 0 AND (\"WaterMode\" <> 'none' OR \"WaterPrice\" = 0) AND \"WaterStart\" >= 0"));
        b.Entity<Room>().Property(x => x.WaterMode).HasMaxLength(10);
        b.Entity<Room>().ToTable(t => t.HasCheckConstraint("ck_rooms_contract", "\"ContractTo\" >= \"ContractFrom\""));
        b.Entity<Room>().Property(x => x.Version).IsRowVersion();
        b.Entity<Tenant>(e =>
        {
            e.ToTable("tenants", t => t.HasCheckConstraint("ck_tenants_main_has_room", "NOT \"IsMain\" OR \"RoomId\" IS NOT NULL"));
            e.Property(x => x.Name).HasMaxLength(100);
            e.Property(x => x.Phone).HasMaxLength(20);
            e.Property(x => x.IdNumber).HasMaxLength(12);
            e.Property(x => x.Version).IsRowVersion();
            e.HasOne(x => x.Room).WithMany(x => x.Tenants).HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Restrict);
            // At most one main per room, enforced by the database.
            e.HasIndex(x => x.RoomId, "IX_tenants_RoomId_main").IsUnique().HasFilter("\"IsMain\"");
            e.HasIndex(x => x.RoomId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Restrict);
            // For counting and listing one owner's people: the one below leaves out those without an ID number.
            e.HasIndex(x => x.OwnerId, "IX_tenants_OwnerId");
            // Code tells this conflict apart by the name.
            e.HasIndex(x => new { x.OwnerId, x.IdNumber }, "IX_tenants_IdNumber").IsUnique().AreNullsDistinct(false)
                .HasFilter("\"IdNumber\" IS NOT NULL");
        });
        b.Entity<Stay>(e =>
        {
            e.ToTable("stays", t =>
            {
                t.HasCheckConstraint("ck_stays_open", "NOT \"IsOpen\" OR (\"MovedOut\" IS NULL AND \"TenantId\" IS NOT NULL)");
                t.HasCheckConstraint("ck_stays_dates", "\"MovedOut\" >= \"MovedIn\"");
            });
            e.Property(x => x.TenantName).HasMaxLength(100);
            e.HasOne(x => x.Room).WithMany().HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Tenant).WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.SetNull);
            e.HasIndex(x => x.RoomId);
            // At most one open stay per person, enforced by the database.
            e.HasIndex(x => x.TenantId, "IX_stays_TenantId_open").IsUnique().HasFilter("\"IsOpen\"");
            e.HasIndex(x => x.TenantId);
        });
        b.Entity<Settings>(e =>
        {
            e.ToTable("settings", t =>
            {
                t.HasCheckConstraint("ck_settings_branch", "\"Id\" = \"BranchId\"");
                t.HasCheckConstraint("ck_settings_valid", "\"ElectricPrice\" >= 0 AND \"WaterPrice\" >= 0");
                t.HasCheckConstraint("ck_settings_water",
                    "\"WaterMode\" IN ('meter', 'person', 'room', 'none') AND (\"WaterMode\" <> 'none' OR \"WaterPrice\" = 0)");
                // Bank and account number come together; a name alone means nothing.
                t.HasCheckConstraint("ck_settings_bank",
                    "(\"BankBin\" IS NULL) = (\"AccountNo\" IS NULL) AND (\"AccountName\" IS NULL OR \"BankBin\" IS NOT NULL)");
            });
            e.Property(x => x.WaterMode).HasMaxLength(10).HasDefaultValue(Water.Meter);
            e.Property(x => x.BankBin).HasMaxLength(6);
            e.Property(x => x.AccountNo).HasMaxLength(19);
            e.Property(x => x.AccountName).HasMaxLength(50);
            e.Property(x => x.Id).ValueGeneratedNever();
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => x.BranchId).IsUnique();
        });
        b.Entity<FeeItem>(e =>
        {
            e.ToTable("fee_items", t => t.HasCheckConstraint("ck_fee_items_amount", "\"Amount\" > 0"));
            e.Property(x => x.Name).HasMaxLength(100);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => new { x.BranchId, x.Name }).IsUnique();
        });
        b.Entity<RoomFee>(e =>
        {
            e.ToTable("room_fees", t => t.HasCheckConstraint("ck_room_fees_amount", "\"Amount\" > 0"));
            e.HasKey(x => new { x.RoomId, x.FeeItemId });
            e.HasOne<Room>().WithMany(x => x.Fees).HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.FeeItem).WithMany().HasForeignKey(x => x.FeeItemId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<Invoice>(e =>
        {
            e.ToTable("invoices", t =>
            {
                t.HasCheckConstraint("ck_invoices_readings",
                    "\"NewElectric\" >= \"OldElectric\" AND \"NewWater\" >= \"OldWater\"");
                t.HasCheckConstraint("ck_invoices_water",
                    "\"WaterMode\" IN ('meter', 'person', 'room', 'none') AND (\"WaterPeople\" IS NOT NULL) = (\"WaterMode\" = 'person')" +
                    " AND \"WaterPeople\" BETWEEN 1 AND 99 AND \"WaterFixed\" >= 0" +
                    " AND CASE WHEN \"WaterMode\" = 'meter' THEN \"WaterFixed\" = 0 ELSE \"NewWater\" = \"OldWater\" END");
                t.HasCheckConstraint("ck_invoices_month", "EXTRACT(DAY FROM \"Month\") = 1");
                t.HasCheckConstraint("ck_invoices_period",
                    "(\"FromDate\" IS NULL AND \"ToDate\" IS NULL OR \"FromDate\" IS NOT NULL AND \"ToDate\" IS NOT NULL" +
                    " AND \"FromDate\" >= \"Month\" AND \"ToDate\" < \"Month\" + INTERVAL '1 month' AND \"FromDate\" <= \"ToDate\")" +
                    " AND (NOT \"Closing\" OR \"ToDate\" IS NOT NULL)");
                t.HasCheckConstraint("ck_invoices_paid", "\"Paid\" BETWEEN 0 AND \"Total\"");
                t.HasCheckConstraint("ck_invoices_paid_at", "\"PaidAt\" IS NULL OR \"Paid\" = \"Total\"");
            });
            e.Property(x => x.Version).IsRowVersion();
            e.Property(x => x.WaterMode).HasMaxLength(10).HasDefaultValue(Water.Meter);
            e.Property(x => x.WaterFixed).HasDefaultValue(0L);
            e.Property(x => x.TenantName).HasMaxLength(100);
            e.HasOne(x => x.Room).WithMany().HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.SetNull);
            e.HasIndex(x => new { x.RoomId, x.Month }).IsUnique().HasFilter("NOT \"Closing\"");
            e.HasIndex(x => new { x.RoomId, x.Month }, "IX_invoices_RoomId_Month_all");
            e.HasIndex(x => x.Month);
        });
        b.Entity<InvoiceFee>(e =>
        {
            e.ToTable("invoice_fees", t => t.HasCheckConstraint("ck_invoice_fees_amount", "\"Amount\" > 0"));
            e.Property(x => x.Name).HasMaxLength(100);
            e.HasOne<Invoice>().WithMany(x => x.Fees).HasForeignKey(x => x.InvoiceId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<Reading>(e =>
        {
            e.ToTable("readings", t =>
            {
                t.HasCheckConstraint("ck_readings_values", "\"NewElectric\" >= 0 AND \"NewWater\" >= 0");
                t.HasCheckConstraint("ck_readings_month", "EXTRACT(DAY FROM \"Month\") = 1");
            });
            e.HasKey(x => new { x.RoomId, x.Month });
            e.HasOne<Room>().WithMany().HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => x.TenantId);
            e.Property(x => x.Version).IsRowVersion();
            e.OwnsMany(x => x.Fees, f => f.ToJson());
        });
        b.Entity<PowerBill>(e =>
        {
            e.ToTable("power_bills", t =>
            {
                t.HasCheckConstraint("ck_power_bills_values", "\"Kwh\" >= 0 AND \"Amount\" >= 0");
                t.HasCheckConstraint("ck_power_bills_month", "EXTRACT(DAY FROM \"Month\") = 1");
            });
            e.HasKey(x => new { x.BranchId, x.Month });
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.Version).IsRowVersion();
        });
        b.Entity<Expense>(e =>
        {
            e.ToTable("expenses", t =>
            {
                t.HasCheckConstraint("ck_expenses_kind", "\"Kind\" IN ('rent', 'water', 'internet', 'wage', 'repair', 'other')");
                t.HasCheckConstraint("ck_expenses_amount", "\"Amount\" > 0");
                t.HasCheckConstraint("ck_expenses_other", "\"Kind\" <> 'other' OR \"Note\" IS NOT NULL");
                t.HasCheckConstraint("ck_expenses_until",
                    "\"Until\" IS NULL OR \"Repeats\" AND EXTRACT(DAY FROM \"Until\") = 1 AND \"Until\" + INTERVAL '1 month' > \"SpentOn\"");
            });
            e.Property(x => x.Kind).HasMaxLength(8);
            e.Property(x => x.Note).HasMaxLength(100);
            e.Property(x => x.Version).IsRowVersion();
            e.HasOne<User>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Restrict);
            // Money history: the branch's delete refuses while it has any.
            e.HasOne<Branch>().WithMany().HasForeignKey(x => x.BranchId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => new { x.OwnerId, x.BranchId, x.SpentOn });
            e.HasIndex(x => new { x.OwnerId, x.BatchId }).IsUnique();
        });
        b.Entity<Payment>(e =>
        {
            e.ToTable("payments", t =>
            {
                t.HasCheckConstraint("ck_payments_amount", "\"Amount\" > 0");
                t.HasCheckConstraint("ck_payments_method", "\"Method\" IN ('cash', 'bank', 'deposit')");
            });
            e.Property(x => x.Method).HasMaxLength(7);
            e.HasOne<Invoice>().WithMany(x => x.Payments).HasForeignKey(x => x.InvoiceId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => x.BatchId);
        });
        b.Entity<Deposit>(e =>
        {
            e.ToTable("deposits", t =>
            {
                t.HasCheckConstraint("ck_deposits_amounts",
                    "\"Amount\" > 0 AND \"DebtPart\" >= 0 AND \"DamagePart\" >= 0 AND \"Refunded\" >= 0");
                // Open: nothing shared out yet. Settled: the batch of its payments is known.
                t.HasCheckConstraint("ck_deposits_state",
                    "CASE WHEN \"SettledOn\" IS NULL THEN \"DebtPart\" = 0 AND \"DamagePart\" = 0 AND \"Refunded\" = 0 AND \"BatchId\" IS NULL" +
                    " ELSE \"BatchId\" IS NOT NULL END");
                t.HasCheckConstraint("ck_deposits_settled",
                    "\"SettledOn\" IS NULL OR \"SettledOn\" >= \"ReceivedOn\" AND \"DebtPart\" + \"DamagePart\" + \"Refunded\" = \"Amount\"");
            });
            e.Property(x => x.TenantName).HasMaxLength(100);
            e.Property(x => x.DamageNote).HasMaxLength(200);
            e.Property(x => x.Version).IsRowVersion();
            // The room's delete refuses while money is held; a settled record goes with its room.
            e.HasOne<Room>().WithMany().HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.SetNull);
            e.HasIndex(x => x.RoomId, "IX_deposits_RoomId_open").IsUnique().HasFilter("\"SettledOn\" IS NULL");
            e.HasIndex(x => x.RoomId);
        });
        b.Entity<Incident>(e =>
        {
            e.ToTable("incidents", t => t.HasCheckConstraint("ck_incidents_cost", "\"Cost\" >= 0"));
            e.Property(x => x.Title).HasMaxLength(100);
            e.HasOne<Room>().WithMany().HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Cascade);
            // Deleting an invoice frees its repairs for the next one.
            e.HasOne<Invoice>().WithMany(x => x.Incidents).HasForeignKey(x => x.InvoiceId).OnDelete(DeleteBehavior.SetNull);
            e.HasIndex(x => x.RoomId);
        });
    }
}
