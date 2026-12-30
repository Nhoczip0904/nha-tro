using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class Expenses : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "expenses",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    OwnerId = table.Column<int>(type: "integer", nullable: false),
                    BranchId = table.Column<int>(type: "integer", nullable: true),
                    Kind = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: false),
                    Amount = table.Column<long>(type: "bigint", nullable: false),
                    SpentOn = table.Column<DateOnly>(type: "date", nullable: false),
                    Repeats = table.Column<bool>(type: "boolean", nullable: false),
                    Until = table.Column<DateOnly>(type: "date", nullable: true),
                    SeriesId = table.Column<Guid>(type: "uuid", nullable: false),
                    BatchId = table.Column<Guid>(type: "uuid", nullable: true),
                    Note = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_expenses", x => x.Id);
                    table.CheckConstraint("ck_expenses_amount", "\"Amount\" > 0");
                    table.CheckConstraint("ck_expenses_kind", "\"Kind\" IN ('rent', 'water', 'internet', 'wage', 'repair', 'other')");
                    table.CheckConstraint("ck_expenses_other", "\"Kind\" <> 'other' OR \"Note\" IS NOT NULL");
                    table.CheckConstraint("ck_expenses_until", "\"Until\" IS NULL OR \"Repeats\" AND EXTRACT(DAY FROM \"Until\") = 1 AND \"Until\" + INTERVAL '1 month' > \"SpentOn\"");
                    table.ForeignKey(
                        name: "FK_expenses_branches_BranchId",
                        column: x => x.BranchId,
                        principalTable: "branches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_expenses_users_OwnerId",
                        column: x => x.OwnerId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_expenses_BranchId",
                table: "expenses",
                column: "BranchId");

            migrationBuilder.CreateIndex(
                name: "IX_expenses_OwnerId_BatchId",
                table: "expenses",
                columns: new[] { "OwnerId", "BatchId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_expenses_OwnerId_BranchId_SpentOn",
                table: "expenses",
                columns: new[] { "OwnerId", "BranchId", "SpentOn" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "expenses");
        }
    }
}
