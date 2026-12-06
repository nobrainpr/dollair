// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @notice Pays a seller for a reserved DOLLAIR warehouse lot. The game delivers the lot after chain finality.
contract DollairMarket is Ownable2Step, Pausable, ReentrancyGuard, EIP712 {
    using SafeERC20 for IERC20;

    enum Status { Open, Filled, Cancelled }

    struct Quote {
        bytes32 listingId;
        bytes32 assetHash;
        address seller;
        address buyer;
        uint256 amount;
        uint64 issuedAt;
        uint64 expiresAt;
        uint64 signerVersion;
    }

    uint64 public constant MAX_QUOTE_LIFETIME = 5 minutes;
    bytes32 private constant QUOTE_TYPEHASH = keccak256(
        "Quote(bytes32 listingId,bytes32 assetHash,address seller,address buyer,uint256 amount,uint64 issuedAt,uint64 expiresAt,uint64 signerVersion)"
    );

    IERC20 public immutable token;
    address public quoteSigner;
    uint64 public signerVersion;
    mapping(address seller => mapping(bytes32 listingId => Status)) public status;

    event Filled(bytes32 indexed listingId, address indexed seller, address indexed buyer, bytes32 assetHash, uint256 amount);
    event Cancelled(bytes32 indexed listingId, address indexed seller);
    event QuoteSignerSet(address indexed signer, uint64 version);

    error InvalidToken();
    error InvalidSigner();
    error InvalidQuote();
    error InvalidSignature();
    error ListingClosed();
    error InvalidTransfer();
    error OwnershipRequired();

    constructor(IERC20Metadata token_, address owner_, address signer_) Ownable(owner_) EIP712("DollairMarket", "1") {
        if (address(token_).code.length == 0 || token_.decimals() != 6) revert InvalidToken();
        token = token_;
        _setQuoteSigner(signer_);
    }

    function buy(Quote calldata quote, bytes calldata signature) external whenNotPaused nonReentrant {
        if (
            quote.listingId == bytes32(0) || quote.assetHash == bytes32(0) || quote.amount == 0 ||
            quote.buyer != msg.sender || quote.seller == msg.sender || quote.seller == address(0) ||
            quote.seller == address(this) || quote.issuedAt > block.timestamp || quote.expiresAt <= block.timestamp ||
            quote.expiresAt - quote.issuedAt > MAX_QUOTE_LIFETIME || quote.signerVersion != signerVersion
        ) revert InvalidQuote();
        if (status[quote.seller][quote.listingId] != Status.Open) revert ListingClosed();

        // Quote is a wholly static tuple and is encoded inline, in the type's declared field order.
        bytes32 hash = _hashTypedDataV4(keccak256(abi.encode(QUOTE_TYPEHASH, quote)));
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(hash, signature);
        if (err != ECDSA.RecoverError.NoError || signer != quoteSigner) revert InvalidSignature();

        status[quote.seller][quote.listingId] = Status.Filled;
        uint256 buyerBefore = token.balanceOf(msg.sender);
        uint256 sellerBefore = token.balanceOf(quote.seller);
        token.safeTransferFrom(msg.sender, quote.seller, quote.amount);
        uint256 buyerAfter = token.balanceOf(msg.sender);
        uint256 sellerAfter = token.balanceOf(quote.seller);
        if (buyerAfter > buyerBefore || buyerBefore - buyerAfter != quote.amount ||
            sellerAfter < sellerBefore || sellerAfter - sellerBefore != quote.amount) revert InvalidTransfer();

        emit Filled(quote.listingId, quote.seller, msg.sender, quote.assetHash, quote.amount);
    }

    /// @notice Cancels only the caller's lot. An on-chain cancellation stays available during a pause.
    function cancel(bytes32 listingId) external {
        if (listingId == bytes32(0)) revert InvalidQuote();
        if (status[msg.sender][listingId] != Status.Open) revert ListingClosed();
        status[msg.sender][listingId] = Status.Cancelled;
        emit Cancelled(listingId, msg.sender);
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    /// @notice Each rotation revokes all earlier quote versions, including when reusing a signer address.
    function setQuoteSigner(address newSigner) external onlyOwner { _setQuoteSigner(newSigner); }

    function renounceOwnership() public view override onlyOwner { revert OwnershipRequired(); }

    function _setQuoteSigner(address newSigner) private {
        if (newSigner == address(0)) revert InvalidSigner();
        quoteSigner = newSigner;
        emit QuoteSignerSet(newSigner, ++signerVersion);
    }
}
