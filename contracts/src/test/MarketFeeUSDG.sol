// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {MockUSDG} from "./MockUSDG.sol";

/// Test token with a one-unit transfer fee, for checking exact settlement.
contract MarketFeeUSDG is MockUSDG {
    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && value != 0) {
            super._update(from, address(0), 1);
            value -= 1;
        }
        super._update(from, to, value);
    }
}
