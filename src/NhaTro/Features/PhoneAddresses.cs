using Microsoft.AspNetCore.Http;
using System.Net;
using System.Net.NetworkInformation;

namespace NhaTro.Features;

/// <summary>The addresses a phone on the same wifi can open this computer at.</summary>
public static class PhoneAddresses
{
    public record Adapter(bool Up, NetworkInterfaceType Type, bool HasGateway, IPAddress[] Addresses);

    /// <summary>Whether any address the server listens on can be reached from another device.</summary>
    public static bool BeyondThisComputer(IEnumerable<string> addresses) => addresses.Select(a => BindingAddress.Parse(a).Host).Any(h =>
        !h.Equals("localhost", StringComparison.OrdinalIgnoreCase) && !(IPAddress.TryParse(h.Trim('[', ']'), out var ip) && IPAddress.IsLoopback(ip)));

    public static string[] OfThisComputer() => Pick(NetworkInterface.GetAllNetworkInterfaces().Select(n =>
    {
        var ip = n.GetIPProperties();
        return new Adapter(n.OperationalStatus == OperationalStatus.Up, n.NetworkInterfaceType,
            ip.GatewayAddresses.Any(g => !g.Address.Equals(IPAddress.Any) && !g.Address.Equals(IPAddress.IPv6Any)),
            ip.UnicastAddresses.Select(a => a.Address).ToArray());
    }));

    /// <summary>Private IPv4 of adapters that are up and have a router behind them: the virtual ones of WSL, Hyper-V,
    /// Docker and VMware have none.</summary>
    public static string[] Pick(IEnumerable<Adapter> adapters) => adapters
        .Where(a => a.Up && a.HasGateway && a.Type is not (NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel))
        .SelectMany(a => a.Addresses).Where(IsPrivate).Select(a => a.ToString()).Distinct().ToArray();

    private static bool IsPrivate(IPAddress a) =>
        a.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork
        && a.GetAddressBytes() is var b && (b[0] == 10 || (b[0] == 172 && b[1] is >= 16 and <= 31) || (b[0] == 192 && b[1] == 168));
}
