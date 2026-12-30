using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class Payments : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<long>(
                name: "Paid",
                table: "invoices",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.CreateTable(
                name: "payments",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    InvoiceId = table.Column<int>(type: "integer", nullable: false),
                    Amount = table.Column<long>(type: "bigint", nullable: false),
                    PaidOn = table.Column<DateOnly>(type: "date", nullable: false),
                    Method = table.Column<string>(type: "character varying(7)", maxLength: 7, nullable: false),
                    BatchId = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_payments", x => x.Id);
                    table.CheckConstraint("ck_payments_amount", "\"Amount\" > 0");
                    table.CheckConstraint("ck_payments_method", "\"Method\" IN ('cash', 'bank', 'deposit')");
                    table.ForeignKey(
                        name: "FK_payments_invoices_InvoiceId",
                        column: x => x.InvoiceId,
                        principalTable: "invoices",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            // Invoices already paid keep their meaning: one cash payment of the whole total, on the day in Vietnam.
            // A 0 đồng invoice gets none. This runs before the checks below, which the rows satisfy only afterwards.
            migrationBuilder.Sql("""
                INSERT INTO payments ("InvoiceId", "Amount", "PaidOn", "Method", "BatchId", "CreatedAt")
                SELECT "Id", "Total", ("PaidAt" AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 'cash', gen_random_uuid(), "PaidAt"
                FROM invoices WHERE "PaidAt" IS NOT NULL AND "Total" > 0;
                UPDATE invoices SET "Paid" = "Total" WHERE "PaidAt" IS NOT NULL;
                """);

            migrationBuilder.AddCheckConstraint(
                name: "ck_invoices_paid",
                table: "invoices",
                sql: "\"Paid\" BETWEEN 0 AND \"Total\"");

            migrationBuilder.AddCheckConstraint(
                name: "ck_invoices_paid_at",
                table: "invoices",
                sql: "\"PaidAt\" IS NULL OR \"Paid\" = \"Total\"");

            migrationBuilder.CreateIndex(
                name: "IX_payments_BatchId",
                table: "payments",
                column: "BatchId");

            migrationBuilder.CreateIndex(
                name: "IX_payments_InvoiceId",
                table: "payments",
                column: "InvoiceId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "payments");

            migrationBuilder.DropCheckConstraint(
                name: "ck_invoices_paid",
                table: "invoices");

            migrationBuilder.DropCheckConstraint(
                name: "ck_invoices_paid_at",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "Paid",
                table: "invoices");
        }
    }
}
