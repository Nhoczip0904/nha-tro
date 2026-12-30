using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace NhaTro.Data.Migrations
{
    /// <inheritdoc />
    public partial class Owners : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_users_single",
                table: "users");

            migrationBuilder.DropIndex(
                name: "IX_tenants_IdNumber",
                table: "tenants");

            migrationBuilder.DropIndex(
                name: "IX_branches_Name_lower",
                table: "branches");

            migrationBuilder.AlterColumn<string>(
                name: "Username",
                table: "users",
                type: "character varying(50)",
                maxLength: 50,
                nullable: true,
                oldClrType: typeof(string),
                oldType: "character varying(50)",
                oldMaxLength: 50);

            migrationBuilder.AlterColumn<int>(
                name: "Id",
                table: "users",
                type: "integer",
                nullable: false,
                oldClrType: typeof(int),
                oldType: "integer")
                .Annotation("Npgsql:IdentitySequenceOptions", "'2', '1', '', '', 'False', '1'")
                .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn);

            migrationBuilder.AddColumn<DateTime>(
                name: "CreatedAt",
                table: "users",
                type: "timestamp with time zone",
                nullable: false,
                defaultValue: new DateTime(1, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified));

            migrationBuilder.AddColumn<string>(
                name: "Email",
                table: "users",
                type: "character varying(254)",
                maxLength: 254,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "FullName",
                table: "users",
                type: "character varying(100)",
                maxLength: 100,
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "IsAdmin",
                table: "users",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "Phone",
                table: "users",
                type: "character varying(20)",
                maxLength: 20,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Status",
                table: "users",
                type: "character varying(11)",
                maxLength: 11,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddColumn<int>(
                name: "OwnerId",
                table: "tenants",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "OwnerId",
                table: "branches",
                type: "integer",
                nullable: true);

            // The account there already is becomes the administrator and owns everything. A database can hold data with no account
            // (setup never run, or the account deleted to reset the password): those rows stay without owner until setup takes them.
            migrationBuilder.Sql("""
                UPDATE users SET "Status" = 'active', "IsAdmin" = true, "CreatedAt" = now();
                ALTER TABLE users ALTER COLUMN "Status" DROP DEFAULT, ALTER COLUMN "IsAdmin" DROP DEFAULT, ALTER COLUMN "CreatedAt" DROP DEFAULT;
                UPDATE branches SET "OwnerId" = 1 WHERE EXISTS (SELECT 1 FROM users WHERE "Id" = 1);
                UPDATE tenants SET "OwnerId" = 1 WHERE EXISTS (SELECT 1 FROM users WHERE "Id" = 1);
                """);

            // EF cannot model an expression index, so these two are written here.
            migrationBuilder.Sql("CREATE UNIQUE INDEX \"IX_users_Email_lower\" ON users (lower(\"Email\"));");

            migrationBuilder.AddCheckConstraint(
                name: "ck_users_status",
                table: "users",
                sql: "\"Status\" IN ('unconfirmed', 'pending', 'active', 'locked')");

            migrationBuilder.CreateIndex(
                name: "IX_tenants_IdNumber",
                table: "tenants",
                columns: new[] { "OwnerId", "IdNumber" },
                unique: true,
                filter: "\"IdNumber\" IS NOT NULL")
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.Sql("CREATE UNIQUE INDEX \"IX_branches_Name_lower\" ON branches (\"OwnerId\", lower(\"Name\")) NULLS NOT DISTINCT;");

            migrationBuilder.AddForeignKey(
                name: "FK_branches_users_OwnerId",
                table: "branches",
                column: "OwnerId",
                principalTable: "users",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_tenants_users_OwnerId",
                table: "tenants",
                column: "OwnerId",
                principalTable: "users",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Without owners everyone's data would be one pile.
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    IF (SELECT count(*) FROM users) > 1 THEN
                        RAISE EXCEPTION 'Không thể hạ cấp khi có nhiều tài khoản';
                    END IF;
                END $$;
                """);

            migrationBuilder.DropForeignKey(
                name: "FK_branches_users_OwnerId",
                table: "branches");

            migrationBuilder.DropForeignKey(
                name: "FK_tenants_users_OwnerId",
                table: "tenants");

            migrationBuilder.DropIndex(
                name: "IX_users_Email_lower",
                table: "users");

            migrationBuilder.DropCheckConstraint(
                name: "ck_users_status",
                table: "users");

            migrationBuilder.DropIndex(
                name: "IX_tenants_IdNumber",
                table: "tenants");

            migrationBuilder.DropIndex(
                name: "IX_branches_Name_lower",
                table: "branches");

            migrationBuilder.DropColumn(
                name: "CreatedAt",
                table: "users");

            migrationBuilder.DropColumn(
                name: "Email",
                table: "users");

            migrationBuilder.DropColumn(
                name: "FullName",
                table: "users");

            migrationBuilder.DropColumn(
                name: "IsAdmin",
                table: "users");

            migrationBuilder.DropColumn(
                name: "Phone",
                table: "users");

            migrationBuilder.DropColumn(
                name: "Status",
                table: "users");

            migrationBuilder.DropColumn(
                name: "OwnerId",
                table: "tenants");

            migrationBuilder.DropColumn(
                name: "OwnerId",
                table: "branches");

            migrationBuilder.AlterColumn<string>(
                name: "Username",
                table: "users",
                type: "character varying(50)",
                maxLength: 50,
                nullable: false,
                defaultValue: "",
                oldClrType: typeof(string),
                oldType: "character varying(50)",
                oldMaxLength: 50,
                oldNullable: true);

            migrationBuilder.AlterColumn<int>(
                name: "Id",
                table: "users",
                type: "integer",
                nullable: false,
                oldClrType: typeof(int),
                oldType: "integer")
                .OldAnnotation("Npgsql:IdentitySequenceOptions", "'2', '1', '', '', 'False', '1'")
                .OldAnnotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn);

            migrationBuilder.AddCheckConstraint(
                name: "ck_users_single",
                table: "users",
                sql: "\"Id\" = 1");

            migrationBuilder.CreateIndex(
                name: "IX_tenants_IdNumber",
                table: "tenants",
                column: "IdNumber",
                unique: true);

            migrationBuilder.Sql("CREATE UNIQUE INDEX \"IX_branches_Name_lower\" ON branches (lower(\"Name\"));");
        }
    }
}
