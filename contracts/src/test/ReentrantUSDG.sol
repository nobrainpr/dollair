// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {MockUSDG} from "./MockUSDG.sol";

/// @notice Test-only hostile token: attempts a nested store call from permit or transferFrom.
contract ReentrantUSDG is MockUSDG {
    address private target;
    bytes private payload;
    bool private duringPermit;
    bool private armed;
    bool public callbackSucceeded;

    function arm(address target_, bytes calldata payload_, bool duringPermit_, uint256 funds) external {
        target = target_;
        payload = payload_;
        duringPermit = duringPermit_;
        armed = true;
        callbackSucceeded = false;
        _mint(address(this), funds);
        _approve(address(this), target_, funds);
    }

    function callback() private {
        armed = false;
        (callbackSucceeded,) = target.call(payload);
    }

    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        public override
    {
        super.permit(owner, spender, value, deadline, v, r, s);
        if (armed && duringPermit) callback();
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        if (armed && !duringPermit) callback();
        return super.transferFrom(from, to, value);
    }
}
