using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class DepositState : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddCheckConstraint(
                name: "ck_deposits_state",
                table: "deposits",
                sql: "CASE WHEN \"SettledOn\" IS NULL THEN \"DebtPart\" = 0 AND \"DamagePart\" = 0 AND \"Refunded\" = 0 AND \"BatchId\" IS NULL ELSE \"BatchId\" IS NOT NULL END");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_deposits_state",
                table: "deposits");
        }
    }
}
