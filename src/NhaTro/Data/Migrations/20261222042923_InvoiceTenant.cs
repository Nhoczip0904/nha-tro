using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class InvoiceTenant : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "TenantId",
                table: "invoices",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_invoices_TenantId",
                table: "invoices",
                column: "TenantId");

            migrationBuilder.AddForeignKey(
                name: "FK_invoices_tenants_TenantId",
                table: "invoices",
                column: "TenantId",
                principalTable: "tenants",
                principalColumn: "Id",
                onDelete: ReferentialAction.SetNull);

            // Old invoices get their person only when exactly one stay-holder of that name was in the room for the billed days.
            // A matching stay whose record was deleted counts as a second candidate. Nothing else on the row changes.
            migrationBuilder.Sql("""
                UPDATE invoices AS i SET "TenantId" = m.person
                FROM (
                    SELECT v."Id" AS invoice, min(s."TenantId") AS person
                    FROM invoices v
                    JOIN stays s ON s."RoomId" = v."RoomId" AND s."TenantName" = v."TenantName"
                        AND (s."MovedIn" IS NULL OR s."MovedIn" <= coalesce(v."ToDate", (v."Month" + INTERVAL '1 month - 1 day')::date))
                        AND (s."IsOpen" OR s."MovedOut" IS NULL OR s."MovedOut" >= coalesce(v."FromDate", v."Month"))
                    GROUP BY v."Id"
                    HAVING count(s."TenantId") = count(*) AND count(DISTINCT s."TenantId") = 1
                ) AS m
                WHERE i."Id" = m.invoice;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_invoices_tenants_TenantId",
                table: "invoices");

            migrationBuilder.DropIndex(
                name: "IX_invoices_TenantId",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "TenantId",
                table: "invoices");
        }
    }
}
