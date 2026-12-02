// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {Vm} from "forge-std/Vm.sol";
import {CounterVault} from "../src/CounterVault.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {PayoutDesk} from "../src/PayoutDesk.sol";
import {BackstopFund, FirstLossTranche} from "../src/Reserves.sol";
import {MockUSDC} from "./mocks/Mocks.sol";

/// @dev Small stateful handler for liquidity requests and fee routing. Foundry runs this handler at depth 100
/// across 1,000 campaigns in CI (100,000 calls) and checks accounting conservation after every sequence.
contract AccountingHandler {
    MockUSDC internal immutable usdc;
    CounterVault internal immutable vault;
    FeeRouter internal immutable router;
    PayoutDesk internal immutable desk;
    BackstopFund internal immutable backstop;
    FirstLossTranche internal immutable firstLoss;
    Vm internal immutable vm;
    address internal immutable exchange;
    address internal immutable trader;
    address internal immutable treasury;

    uint256 public deposited;
    uint256 public withdrawn;
    uint256 public payoutLiabilityCreated;
    uint256 public payoutPaid;
    uint256 public feesRouted;
    uint256 public feeDestinations;
    uint256 public counterFeeIncome;

    constructor(BaseRefs memory refs) {
        usdc = refs.usdc;
        vault = refs.vault;
        router = refs.router;
        desk = refs.desk;
        backstop = refs.backstop;
        firstLoss = refs.firstLoss;
        vm = refs.vm;
        exchange = refs.exchange;
        trader = refs.trader;
        treasury = refs.treasury;
    }

    struct BaseRefs {
        MockUSDC usdc;
        CounterVault vault;
        FeeRouter router;
        PayoutDesk desk;
        BackstopFund backstop;
        FirstLossTranche firstLoss;
        Vm vm;
        address exchange;
        address trader;
        address treasury;
    }

    function deposit(uint256 seed) external {
        uint256 amount = seed % 1_000_000_000 + 1_000_000; // $1 to $1,001 USDC
        usdc.mint(address(this), amount);
        usdc.approve(address(vault), amount);
        vault.requestDeposit(amount);
        deposited += amount;
        vault.settle(50);
    }

    function withdraw(uint256 seed) external {
        uint256 balance = vault.balanceOf(address(this));
        if (balance == 0) return;
        uint256 shares = seed % balance + 1;
        uint256 beforeBalance = usdc.balanceOf(address(this));
        try vault.requestWithdraw(shares) returns (uint256) {
            vault.settle(50);
            withdrawn += usdc.balanceOf(address(this)) - beforeBalance;
        } catch {}
    }

    function routeFee(uint256 seed) external {
        uint256 fee = seed % 1_000_000_000 + 1;
        uint256 vaultBefore = usdc.balanceOf(address(vault));
        uint256 backstopBefore = usdc.balanceOf(address(backstop));
        uint256 firstLossBefore = usdc.balanceOf(address(firstLoss));
        uint256 treasuryBefore = usdc.balanceOf(treasury);
        uint256 rebateBefore = usdc.balanceOf(address(this));

        usdc.mint(address(this), fee);
        usdc.approve(address(router), fee);
        router.route(fee, address(this));

        uint256 sent = usdc.balanceOf(address(vault)) - vaultBefore + usdc.balanceOf(address(backstop)) - backstopBefore
            + usdc.balanceOf(address(firstLoss)) - firstLossBefore + usdc.balanceOf(treasury) - treasuryBefore
            + usdc.balanceOf(address(this)) - rebateBefore + fee;
        // `fee` was minted to this handler; subtract that mint when accounting for the rebate delta.
        feeDestinations += sent - fee;
        counterFeeIncome += usdc.balanceOf(address(vault)) - vaultBefore;
        feesRouted += fee;
    }

    function createPayoutLiability(uint256 seed) external {
        uint256 amount = seed % 100_000_000 + 1; // up to $100 USDC
        vm.prank(exchange);
        desk.defer(trader, amount);
        payoutLiabilityCreated += amount;
    }

    function claimPayout(uint256 seed) external {
        uint256 count = desk.nextClaimId() - 1;
        if (count == 0) return;
        uint256 id = seed % count + 1;
        (,, uint64 claimableAt,, bool claimed) = desk.claims(id);
        if (claimed) return;
        vm.warp(claimableAt);
        try desk.claim(id) {
            (, uint128 amount,,,) = desk.claims(id);
            payoutPaid += amount;
        } catch {}
    }
}

contract ProtocolAccountingInvariantTest is Base {
    uint256 private constant INITIAL_VAULT_CASH = 100_000e6;
    AccountingHandler private handler;

    function setUp() public override {
        super.setUp();
        handler = new AccountingHandler(
            AccountingHandler.BaseRefs(
                usdc, vault, router, desk, backstop, firstLoss, vm, address(exchange), trader, treasury
            )
        );
        targetContract(address(handler));
    }

    function invariant_protocolAccountingConservesAssetsSharesAndFees() public view {
        uint256 held = usdc.balanceOf(address(vault));
        assertEq(
            held,
            INITIAL_VAULT_CASH + handler.deposited() + handler.counterFeeIncome() - handler.withdrawn()
                - handler.payoutPaid()
        );

        uint256 unclaimed;
        for (uint256 id = 1; id < desk.nextClaimId(); ++id) {
            (, uint128 amount,,, bool claimed) = desk.claims(id);
            if (!claimed) unclaimed += amount;
        }
        assertEq(desk.outstanding(), unclaimed);
        assertEq(unclaimed + handler.payoutPaid(), handler.payoutLiabilityCreated());

        assertEq(
            vault.totalSupply(),
            vault.balanceOf(lp) + vault.balanceOf(address(handler)) + vault.balanceOf(address(vault))
        );

        uint256 cash = vault.cashUsdc();
        int256 nav = int256(cash) - int256(desk.outstanding()) - exchange.traderUnrealizedPnlUsdc()
            - int256(vault.optionReserveUsdc());
        uint256 expectedNav = nav > 0 ? uint256(nav) : 0;
        assertEq(vault.navUsdc(), expectedNav);

        uint256 reserved = exchange.counterReserveUsdc() + desk.outstanding() + vault.optionReserveUsdc();
        assertEq(vault.freeCash(), cash > reserved ? cash - reserved : 0);
        assertEq(handler.feeDestinations(), handler.feesRouted());

        uint256 accountedUsdc = usdc.balanceOf(lp) + usdc.balanceOf(trader) + usdc.balanceOf(address(vault))
            + usdc.balanceOf(address(exchange)) + usdc.balanceOf(address(router)) + usdc.balanceOf(address(backstop))
            + usdc.balanceOf(address(firstLoss)) + usdc.balanceOf(treasury) + usdc.balanceOf(address(desk))
            + usdc.balanceOf(address(handler));
        assertEq(accountedUsdc, usdc.totalSupply());
    }
}
