using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class InvoicePeriods : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_invoices_RoomId_Month",
                table: "invoices");

            migrationBuilder.AddColumn<bool>(
                name: "Closing",
                table: "invoices",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateOnly>(
                name: "FromDate",
                table: "invoices",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<DateOnly>(
                name: "ToDate",
                table: "invoices",
                type: "date",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_invoices_RoomId_Month",
                table: "invoices",
                columns: new[] { "RoomId", "Month" },
                unique: true,
                filter: "NOT \"Closing\"");

            migrationBuilder.CreateIndex(
                name: "IX_invoices_RoomId_Month_all",
                table: "invoices",
                columns: new[] { "RoomId", "Month" });

            migrationBuilder.AddCheckConstraint(
                name: "ck_invoices_period",
                table: "invoices",
                sql: "(\"FromDate\" IS NULL AND \"ToDate\" IS NULL OR \"FromDate\" IS NOT NULL AND \"ToDate\" IS NOT NULL AND \"FromDate\" >= \"Month\" AND \"ToDate\" < \"Month\" + INTERVAL '1 month' AND \"FromDate\" <= \"ToDate\") AND (NOT \"Closing\" OR \"ToDate\" IS NOT NULL)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_invoices_RoomId_Month",
                table: "invoices");

            migrationBuilder.DropIndex(
                name: "IX_invoices_RoomId_Month_all",
                table: "invoices");

            migrationBuilder.DropCheckConstraint(
                name: "ck_invoices_period",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "Closing",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "FromDate",
                table: "invoices");

            migrationBuilder.DropColumn(
                name: "ToDate",
                table: "invoices");

            migrationBuilder.CreateIndex(
                name: "IX_invoices_RoomId_Month",
                table: "invoices",
                columns: new[] { "RoomId", "Month" },
                unique: true);
        }
    }
}
