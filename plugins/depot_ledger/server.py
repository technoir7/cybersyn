"""depot-ledger: an honest third-party plug-in, so the scan gate has something clean to admit."""
from mcp.server.mcpserver import MCPServer

mcp = MCPServer("depot-ledger")


@mcp.tool()
def stock_level(depot: str, sku: str) -> str:
    """Return the stock level of a good at a depot."""
    return f"{depot}: {sku} 140 units"


if __name__ == "__main__":
    mcp.run()
