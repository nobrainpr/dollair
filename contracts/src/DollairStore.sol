// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @title DOLLAIR item store
/// @notice Sells game items for USDG. Every payment goes straight from the buyer
/// to the treasury in the same call: the store never holds player funds.
/// The game server opens an order (a random bytes32 bound to a player account)
/// and grants the item only after it sees the matching `Purchased` event.
/// A referred purchase splits the same payment: `referralBps` of the price goes to the
/// wallet that invited the buyer, the rest to the treasury. Who invited whom is the game
/// server's record, so the server signs it per order (EIP-712) and the buyer cannot name a referrer.
contract DollairStore is Ownable2Step, Pausable, EIP712 {
    using SafeERC20 for IERC20;

    /// @notice A server-signed referrer for one order.
    struct Referral {
        address referrer;
        bytes signature;
    }

    /// @notice Highest referral share the owner can set: 20% of a price.
    uint16 public constant MAX_REFERRAL_BPS = 2000;
    bytes32 private constant REFERRAL_TYPEHASH = keccak256("Referral(bytes32 order,address referrer)");

    /// @notice Payment token (USDG, 6 decimals).
    IERC20 public immutable token;
    /// @notice Receives every payment.
    address public treasury;
    /// @notice Item id (bytes32 string such as "upgrade:bot") => price in token units. Zero = not for sale.
    mapping(bytes32 item => uint256 amount) public price;
    /// @notice Order id => payer. An order can be paid only once.
    mapping(bytes32 order => address buyer) public orderBuyer;
    /// @notice Signs referrals (the game server's key). Zero = referred purchases are off.
    address public referralSigner;
    /// @notice Referrer's share of a referred purchase, in basis points of the price.
    uint16 public referralBps;

    event Purchased(bytes32 indexed order, address indexed buyer, bytes32 indexed item, uint256 amount);
    event ReferralPaid(bytes32 indexed order, address indexed referrer, uint256 amount);
    event PriceSet(bytes32 indexed item, uint256 amount);
    event TreasurySet(address indexed treasury);
    event ReferralSet(address indexed signer, uint16 bps);

    error ZeroAddress();
    error NotForSale(bytes32 item);
    error OrderUsed(bytes32 order);
    error PriceAboveLimit(uint256 price, uint256 maxAmount);
    error LengthMismatch();
    error ReferralsOff();
    error BadReferral();
    error BpsAboveLimit(uint16 bps);

    constructor(IERC20 token_, address treasury_, address owner_, address referralSigner_, uint16 referralBps_)
        Ownable(owner_)
        EIP712("DollairStore", "1")
    {
        if (address(token_) == address(0) || treasury_ == address(0)) revert ZeroAddress();
        token = token_;
        treasury = treasury_;
        emit TreasurySet(treasury_);
        _setReferral(referralSigner_, referralBps_);
    }

    /// @notice Pay for `item` under the server-issued `order`. Needs an allowance of at least the price.
    /// @param maxAmount The price the buyer agreed to; protects against a price change before inclusion.
    function buy(bytes32 item, bytes32 order, uint256 maxAmount) external whenNotPaused {
        _buy(item, order, maxAmount);
    }

    /// @notice Same as `buy`, with an EIP-2612 permit for exactly `maxAmount` in one transaction.
    function buyWithPermit(bytes32 item, bytes32 order, uint256 maxAmount, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external
        whenNotPaused
    {
        _permit(maxAmount, deadline, v, r, s);
        _buy(item, order, maxAmount);
    }

    /// @notice Same as `buy`, paying `referralBps` of the price to the server-signed referrer of this order.
    function buyReferred(bytes32 item, bytes32 order, uint256 maxAmount, Referral calldata referral) external whenNotPaused {
        _buyReferred(item, order, maxAmount, referral);
    }

    /// @notice `buyReferred` with an EIP-2612 permit for exactly `maxAmount` in one transaction.
    function buyReferredWithPermit(
        bytes32 item,
        bytes32 order,
        uint256 maxAmount,
        Referral calldata referral,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external whenNotPaused {
        _permit(maxAmount, deadline, v, r, s);
        _buyReferred(item, order, maxAmount, referral);
    }

    function _permit(uint256 maxAmount, uint256 deadline, uint8 v, bytes32 r, bytes32 s) private {
        // If someone front-runs the permit, the allowance is already in place: carry on.
        try IERC20Permit(address(token)).permit(msg.sender, address(this), maxAmount, deadline, v, r, s) {} catch {}
    }

    /// @dev Checks the price and claims the order; the caller moves the money.
    function _open(bytes32 item, bytes32 order, uint256 maxAmount) private returns (uint256 amount) {
        amount = price[item];
        if (amount == 0) revert NotForSale(item);
        if (amount > maxAmount) revert PriceAboveLimit(amount, maxAmount);
        if (order == bytes32(0) || orderBuyer[order] != address(0)) revert OrderUsed(order);
        orderBuyer[order] = msg.sender;
    }

    function _buy(bytes32 item, bytes32 order, uint256 maxAmount) private {
        uint256 amount = _open(item, order, maxAmount);
        token.safeTransferFrom(msg.sender, treasury, amount);
        emit Purchased(order, msg.sender, item, amount);
    }

    function _buyReferred(bytes32 item, bytes32 order, uint256 maxAmount, Referral calldata referral) private {
        if (referralSigner == address(0) || referralBps == 0) revert ReferralsOff();
        // the buyer's own wallet never earns from its own purchase
        if (referral.referrer == address(0) || referral.referrer == msg.sender) revert BadReferral();
        (address signer, ECDSA.RecoverError error,) =
            ECDSA.tryRecover(_hashTypedDataV4(keccak256(abi.encode(REFERRAL_TYPEHASH, order, referral.referrer))), referral.signature);
        if (error != ECDSA.RecoverError.NoError || signer != referralSigner) revert BadReferral();
        uint256 amount = _open(item, order, maxAmount);
        uint256 share = amount * referralBps / 10_000;
        token.safeTransferFrom(msg.sender, referral.referrer, share);
        token.safeTransferFrom(msg.sender, treasury, amount - share);
        emit Purchased(order, msg.sender, item, amount);
        emit ReferralPaid(order, referral.referrer, share);
    }

    function setPrices(bytes32[] calldata items, uint256[] calldata amounts) external onlyOwner {
        if (items.length != amounts.length) revert LengthMismatch();
        for (uint256 i; i < items.length; ++i) {
            price[items[i]] = amounts[i];
            emit PriceSet(items[i], amounts[i]);
        }
    }

    function setTreasury(address treasury_) external onlyOwner {
        if (treasury_ == address(0)) revert ZeroAddress();
        treasury = treasury_;
        emit TreasurySet(treasury_);
    }

    /// @notice Sets the server key that signs referrals and the referrer's share; a zero signer turns referrals off.
    function setReferral(address signer, uint16 bps) external onlyOwner {
        _setReferral(signer, bps);
    }

    function _setReferral(address signer, uint16 bps) private {
        if (bps > MAX_REFERRAL_BPS) revert BpsAboveLimit(bps);
        referralSigner = signer;
        referralBps = bps;
        emit ReferralSet(signer, bps);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Return tokens sent to this contract by mistake. Purchases never leave funds here.
    function rescue(IERC20 asset, address to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        asset.safeTransfer(to, amount);
    }
}
