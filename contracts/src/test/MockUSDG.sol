// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";

/// @notice Test stand-in for USDG: 6 decimals and EIP-2612 permit, freely mintable. Never deploy to a real network.
contract MockUSDG is ERC20, ERC20Permit {
    constructor() ERC20("Global Dollar (test)", "USDG") ERC20Permit("Global Dollar (test)") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
