// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Lie-brary — a bluffing word game where nobody, not even the dealer, sees the tiles.
/// @notice 2-5 players each get secret letter tiles, dealt by the chain with encrypted randomness. On your turn
///         you claim a word that you say can be spelled from ALL the tiles on the table (everyone's together),
///         longer than the last claim, or you call "LIAR!" on the last claim. The chain counts the letters on
///         the encrypted tiles and reveals only TRUE or FALSE. Wrong call or a lie: lose a life. Each life
///         lost also costs a tile. Last player standing wins.
///
///         A tile is an index into BAG (32 tiles, common letters repeated). Equal letters sit next to each
///         other, so "is this tile an E" is a range check on the encrypted index.
contract Liebrary is ZamaEthereumConfig {
    bytes public constant BAG = "AAAEEEEIIIOOOURRSSTTNNLDCMPHBGYF";
    uint8 public constant MAX_SEATS = 5;
    uint8 public constant START_LIVES = 3;
    uint8 public constant MIN_WORD = 3;
    uint8 public constant MAX_WORD = 8;
    uint64 public constant TURN_TIMEOUT = 3 minutes;
    uint16 public constant START_RATING = 1000;
    /// FHE work per transaction is capped; a "pair" is one (tile, letter) comparison. Racks are counted in batches
    /// that stay under both the total budget and the sequential-depth budget (tiles per count).
    uint16 public constant PAIRS_PER_TX = 40; // verified on Sepolia: 10 tiles x 4 letters in one tx
    uint8 public constant TILES_PER_TX = 10;

    enum Status {
        None,
        Lobby, // waiting for players
        Bidding, // players claim words or call liar
        Checking, // counting letters on the encrypted tiles (one player per tx)
        Revealing, // TRUE/FALSE is being publicly decrypted
        Done
    }

    struct Table {
        address host;
        uint8 seats;
        Status status;
        uint8 round;
        uint8 turn; // seat whose move it is
        uint8 claimer; // seat that made the current claim
        uint8 caller; // seat that called liar
        uint8 tallied; // seats counted so far (Checking)
        bool inviteOnly;
        bool lastTruth;
        uint64 lastAction;
        address winner;
        string claim; // current word ("" = no claim yet this round)
        address[] players;
        uint8[] lives;
        uint8[] tileCount;
    }

    struct Need {
        uint8 lo; // range of BAG indices holding this letter
        uint8 hi;
        uint8 count; // how many the word needs
    }

    struct Player {
        string name;
        uint16 rating;
        uint32 wins;
        uint32 losses;
        uint16 streak;
        uint16 bestStreak;
        bool joined;
    }

    uint256 public tableCount;
    mapping(uint256 => Table) private _tables;
    mapping(uint256 => mapping(address => bool)) public invited;
    mapping(uint256 => mapping(uint8 => euint8[5])) private _tiles; // [table][seat][k]
    mapping(uint256 => Need[]) private _needs;
    mapping(uint256 => euint8[]) private _counts;
    mapping(uint256 => ebool) private _truth;
    // the last showdown's tiles (kept after the next deal so everyone can see who held what)
    mapping(uint256 => mapping(uint8 => euint8[5])) private _shown;
    mapping(uint256 => uint8[]) private _shownCount;

    mapping(address => Player) public players;
    address[] public roster;
    mapping(address => address) public sessionOf;
    mapping(address => address) public ownerOfSession;

    event Registered(address indexed player, string name, address session);
    event TableCreated(uint256 indexed id, address indexed host, uint8 seats, bool inviteOnly);
    event Invited(uint256 indexed id, address indexed who);
    event Joined(uint256 indexed id, address indexed player, uint8 seat);
    event RoundStarted(uint256 indexed id, uint8 round, uint8 starter);
    event Claimed(uint256 indexed id, uint8 round, uint8 seat, string word);
    event LiarCalled(uint256 indexed id, uint8 round, uint8 caller, uint8 claimer, string word);
    event Tallied(uint256 indexed id, uint8 done, uint8 total);
    event Resolved(uint256 indexed id, uint8 round, string word, uint8 claimer, uint8 caller, bool truth, uint8 loser);
    event TimedOut(uint256 indexed id, uint8 round, uint8 seat);
    event GameOver(uint256 indexed id, address winner);

    error WrongStatus();
    error NotYourTurn();
    error NotAPlayer();
    error Full();
    error BadWord();
    error NoClaim();
    error TooEarly();
    error BadName();
    error BadSession();
    error NotHost();

    // ───────────────────────── players ─────────────────────────

    /// @notice Pick a name and authorise an in-browser game key; ETH sent is forwarded to it for gas.
    function register(string calldata name, address session) external payable {
        uint256 len = bytes(name).length;
        if (len == 0 || len > 20) revert BadName();
        if (ownerOfSession[msg.sender] != address(0)) revert BadSession();
        _ensure(msg.sender);
        players[msg.sender].name = name;
        address old = sessionOf[msg.sender];
        if (old != session) {
            if (session != address(0)) {
                if (ownerOfSession[session] != address(0) || players[session].joined) revert BadSession();
                ownerOfSession[session] = msg.sender;
            }
            if (old != address(0)) delete ownerOfSession[old];
            sessionOf[msg.sender] = session;
        }
        if (msg.value > 0) {
            (bool ok, ) = payable(session == address(0) ? msg.sender : session).call{value: msg.value}("");
            require(ok);
        }
        emit Registered(msg.sender, name, session);
    }

    // ───────────────────────── lobby ─────────────────────────

    /// @param seats 2-5 players. @param guests if non-empty, only these addresses may sit down.
    function createTable(uint8 seats, address[] calldata guests) external returns (uint256 id) {
        if (seats < 2 || seats > MAX_SEATS || guests.length >= seats) revert Full();
        address me = _who();
        _ensure(me);
        id = ++tableCount;
        Table storage t = _tables[id];
        t.host = me;
        t.seats = seats;
        t.status = Status.Lobby;
        t.inviteOnly = guests.length > 0;
        t.lastAction = uint64(block.timestamp);
        emit TableCreated(id, me, seats, t.inviteOnly);
        for (uint256 i = 0; i < guests.length; i++) {
            invited[id][guests[i]] = true;
            emit Invited(id, guests[i]);
        }
        _sit(id, t, me);
    }

    function joinTable(uint256 id) external {
        Table storage t = _tables[id];
        if (t.status != Status.Lobby) revert WrongStatus();
        address me = _who();
        if (t.inviteOnly && !invited[id][me]) revert NotAPlayer();
        for (uint256 i = 0; i < t.players.length; i++) if (t.players[i] == me) revert NotAPlayer();
        if (t.players.length >= t.seats) revert Full();
        _ensure(me);
        _sit(id, t, me);
        if (t.players.length == t.seats) _startRound(id, t, 0);
    }

    /// @notice The host invites someone else (a friend or a house bot) while the table is open.
    function invite(uint256 id, address who) external {
        Table storage t = _tables[id];
        if (t.status != Status.Lobby) revert WrongStatus();
        if (_who() != t.host) revert NotHost();
        invited[id][who] = true;
        emit Invited(id, who);
    }

    /// @notice The host may start early with whoever has sat down (at least 2).
    function start(uint256 id) external {
        Table storage t = _tables[id];
        if (t.status != Status.Lobby) revert WrongStatus();
        if (_who() != t.host) revert NotHost();
        if (t.players.length < 2) revert Full();
        _startRound(id, t, 0);
    }

    function _sit(uint256 id, Table storage t, address p) private {
        t.players.push(p);
        t.lives.push(START_LIVES);
        t.tileCount.push(0);
        emit Joined(id, p, uint8(t.players.length - 1));
    }

    // ───────────────────────── a round ─────────────────────────

    /// @dev Deal fresh secret tiles: lives + 2 per player (5, 4, 3). Each player may decrypt only their own.
    function _startRound(uint256 id, Table storage t, uint8 starter) private {
        t.round += 1;
        t.status = Status.Bidding;
        t.claim = "";
        t.turn = starter;
        t.lastAction = uint64(block.timestamp);
        for (uint8 s = 0; s < t.players.length; s++) {
            uint8 n = t.lives[s] == 0 ? 0 : t.lives[s] + 2;
            t.tileCount[s] = n;
            for (uint8 k = 0; k < n; k++) {
                euint8 tile = FHE.randEuint8(32); // uniform index into BAG
                _grant(tile, t.players[s]);
                _tiles[id][s][k] = tile;
            }
        }
        emit RoundStarted(id, t.round, starter);
    }

    /// @notice Claim that `word` can be spelled from all tiles on the table. Must be longer than the last claim.
    function claim(uint256 id, string calldata word) external {
        Table storage t = _tables[id];
        if (t.status != Status.Bidding) revert WrongStatus();
        uint8 seat = _seatOnTurn(t);
        bytes memory w = bytes(word);
        uint256 total = 0;
        for (uint8 s = 0; s < t.players.length; s++) total += t.tileCount[s];
        if (w.length < MIN_WORD || w.length > MAX_WORD || w.length > total || w.length <= bytes(t.claim).length) revert BadWord();
        for (uint256 i = 0; i < w.length; i++) {
            (, , bool found) = _range(w[i]);
            if (!found) revert BadWord();
        }
        t.claim = word;
        t.claimer = seat;
        t.turn = _nextAlive(t, seat);
        t.lastAction = uint64(block.timestamp);
        emit Claimed(id, t.round, seat, word);
    }

    /// @notice "LIAR!" — the chain will count the letters on every encrypted tile.
    function callLiar(uint256 id) external {
        Table storage t = _tables[id];
        if (t.status != Status.Bidding) revert WrongStatus();
        if (bytes(t.claim).length == 0) revert NoClaim();
        uint8 seat = _seatOnTurn(t);
        t.caller = seat;
        t.status = Status.Checking;
        t.tallied = 0;
        t.lastAction = uint64(block.timestamp);

        // which letters, how many of each
        delete _needs[id];
        delete _counts[id];
        bytes memory w = bytes(t.claim);
        for (uint256 i = 0; i < w.length; i++) {
            (uint8 lo, uint8 hi, ) = _range(w[i]);
            bool seen = false;
            for (uint256 j = 0; j < _needs[id].length; j++) {
                if (_needs[id][j].lo == lo) {
                    _needs[id][j].count += 1;
                    seen = true;
                    break;
                }
            }
            if (!seen) {
                _needs[id].push(Need(lo, hi, 1));
                euint8 zero = FHE.asEuint8(0);
                FHE.allowThis(zero);
                _counts[id].push(zero);
            }
        }
        emit LiarCalled(id, t.round, seat, t.claimer, t.claim);
        // start counting right away: for a typical claim at a small table this is the only counting transaction
        _tally(id, t);
    }

    /// @notice Count the claimed letters among the next players' encrypted tiles, as many racks as fit in one
    ///         transaction. Anyone may call (the app does); the last batch also decides TRUE/FALSE and opens the result
    ///         and the round's tiles.
    function tally(uint256 id) external {
        Table storage t = _tables[id];
        if (t.status != Status.Checking) revert WrongStatus();
        _tally(id, t);
    }

    function _tally(uint256 id, Table storage t) private {
        Need[] storage needs = _needs[id];
        euint8[] storage counts = _counts[id];
        uint256 pairs = 0;
        uint256 tiles = 0;
        uint8 n = uint8(t.players.length);
        while (t.tallied < n) {
            uint8 s = t.tallied;
            uint256 rack = t.tileCount[s];
            // at least one rack per call; stop before a rack would break the budget
            if (pairs > 0 && (pairs + rack * needs.length > PAIRS_PER_TX || tiles + rack > TILES_PER_TX)) break;
            for (uint8 k = 0; k < rack; k++) {
                euint8 tile = _tiles[id][s][k];
                for (uint256 j = 0; j < needs.length; j++) {
                    ebool hit = needs[j].lo == needs[j].hi
                        ? FHE.eq(tile, needs[j].lo)
                        : FHE.and(FHE.ge(tile, needs[j].lo), FHE.le(tile, needs[j].hi));
                    counts[j] = FHE.add(counts[j], FHE.asEuint8(hit));
                }
            }
            pairs += rack * needs.length;
            tiles += rack;
            t.tallied = s + 1;
        }
        for (uint256 j = 0; j < needs.length; j++) FHE.allowThis(counts[j]);
        emit Tallied(id, t.tallied, n);

        if (t.tallied == n) {
            ebool ok = FHE.asEbool(true);
            for (uint256 j = 0; j < needs.length; j++) ok = FHE.and(ok, FHE.ge(counts[j], needs[j].count));
            FHE.allowThis(ok);
            FHE.makePubliclyDecryptable(ok);
            _truth[id] = ok;
            // showdown: everyone's tiles for this round are opened, so all can see who held what
            delete _shownCount[id];
            for (uint8 p = 0; p < n; p++) {
                _shownCount[id].push(t.tileCount[p]);
                for (uint8 k = 0; k < t.tileCount[p]; k++) {
                    FHE.makePubliclyDecryptable(_tiles[id][p][k]);
                    _shown[id][p][k] = _tiles[id][p][k];
                }
            }
            t.status = Status.Revealing;
        }
    }

    /// @notice Post the decrypted TRUE/FALSE with the KMS proof. Anyone may call.
    function resolve(uint256 id, bytes calldata cleartexts, bytes calldata proof) external {
        Table storage t = _tables[id];
        if (t.status != Status.Revealing) revert WrongStatus();
        bytes32[] memory h = new bytes32[](1);
        h[0] = FHE.toBytes32(_truth[id]);
        FHE.checkSignatures(h, cleartexts, proof);
        bool truth = abi.decode(cleartexts, (bool));

        uint8 loser = truth ? t.caller : t.claimer;
        t.lastTruth = truth;
        emit Resolved(id, t.round, t.claim, t.claimer, t.caller, truth, loser);
        _loseLife(id, t, loser);
    }

    /// @notice A player who stalls past TURN_TIMEOUT loses a life.
    function timeout(uint256 id) external {
        Table storage t = _tables[id];
        if (t.status != Status.Bidding) revert WrongStatus();
        if (block.timestamp < t.lastAction + TURN_TIMEOUT) revert TooEarly();
        emit TimedOut(id, t.round, t.turn);
        _loseLife(id, t, t.turn);
    }

    function _loseLife(uint256 id, Table storage t, uint8 loser) private {
        t.lives[loser] -= 1;
        uint8 alive = 0;
        uint8 last = 0;
        for (uint8 s = 0; s < t.players.length; s++) {
            if (t.lives[s] > 0) {
                alive++;
                last = s;
            }
        }
        if (alive <= 1) {
            t.status = Status.Done;
            t.winner = t.players[last];
            t.lastAction = uint64(block.timestamp);
            _rate(t, last);
            emit GameOver(id, t.winner);
            return;
        }
        _startRound(id, t, t.lives[loser] > 0 ? loser : _nextAlive(t, loser));
    }

    function _rate(Table storage t, uint8 w) private {
        Player storage pw = players[t.players[w]];
        uint16 gain = 0;
        for (uint8 s = 0; s < t.players.length; s++) {
            if (s == w) continue;
            Player storage pl = players[t.players[s]];
            int256 g = 12 + (int256(uint256(pl.rating)) - int256(uint256(pw.rating))) / 30;
            if (g < 4) g = 4;
            if (g > 24) g = 24;
            gain += uint16(uint256(g));
            pl.rating = pl.rating > uint16(uint256(g)) + 100 ? pl.rating - uint16(uint256(g)) : 100;
            pl.losses += 1;
            pl.streak = 0;
        }
        pw.rating += gain;
        pw.wins += 1;
        pw.streak += 1;
        if (pw.streak > pw.bestStreak) pw.bestStreak = pw.streak;
    }

    // ───────────────────────── views ─────────────────────────

    function getTable(uint256 id) external view returns (Table memory) {
        return _tables[id];
    }

    function tileHandles(uint256 id, uint8 seat) external view returns (euint8[5] memory) {
        return _tiles[id][seat];
    }

    /// @notice Tiles of the last showdown (publicly decryptable).
    function shownHandles(uint256 id, uint8 seat) external view returns (euint8[5] memory, uint8 count) {
        count = seat < _shownCount[id].length ? _shownCount[id][seat] : 0;
        return (_shown[id][seat], count);
    }

    function truthHandle(uint256 id) external view returns (ebool) {
        return _truth[id];
    }

    function rosterSize() external view returns (uint256) {
        return roster.length;
    }

    function leaderboard(uint256 from, uint256 count) external view returns (address[] memory addrs, Player[] memory stats) {
        uint256 end = from + count > roster.length ? roster.length : from + count;
        uint256 n = end > from ? end - from : 0;
        addrs = new address[](n);
        stats = new Player[](n);
        for (uint256 i = 0; i < n; i++) {
            addrs[i] = roster[from + i];
            stats[i] = players[addrs[i]];
        }
    }

    // ───────────────────────── internals ─────────────────────────

    /// @dev BAG index range of a letter (A-Z, upper case).
    function _range(bytes1 c) private pure returns (uint8 lo, uint8 hi, bool found) {
        bytes memory bag = BAG;
        for (uint8 i = 0; i < bag.length; i++) {
            if (bag[i] == c) {
                if (!found) {
                    lo = i;
                    found = true;
                }
                hi = i;
            }
        }
    }

    function _seatOnTurn(Table storage t) private view returns (uint8) {
        if (t.players[t.turn] != _who()) revert NotYourTurn();
        return t.turn;
    }

    function _nextAlive(Table storage t, uint8 from) private view returns (uint8) {
        uint8 n = uint8(t.players.length);
        for (uint8 i = 1; i <= n; i++) {
            uint8 s = (from + i) % n;
            if (t.lives[s] > 0) return s;
        }
        return from;
    }

    function _who() private view returns (address) {
        address o = ownerOfSession[msg.sender];
        return o == address(0) ? msg.sender : o;
    }

    function _ensure(address p) private {
        Player storage pl = players[p];
        if (!pl.joined) {
            pl.joined = true;
            pl.rating = START_RATING;
            roster.push(p);
        }
    }

    function _grant(euint8 v, address player) private {
        FHE.allowThis(v);
        FHE.allow(v, player);
        address s = sessionOf[player];
        if (s != address(0)) FHE.allow(v, s);
    }
}
