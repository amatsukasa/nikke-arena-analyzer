from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy import select, func
from sqlalchemy import Column, Integer, SmallInteger, String, Boolean, ForeignKey, Date, DateTime, Float, UniqueConstraint, CheckConstraint, Index, JSON, Uuid
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base

class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    hashed_password = Column(String, nullable=False)
    role = Column(String, default="user")  # "admin" or "user"
    is_banned = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

class AppUser(Base):
    __tablename__ = "app_users"
    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    hashed_password = Column(String, nullable=False)
    role = Column(String, default="contributor") # "admin" or "contributor"
    is_banned = Column(Boolean, default=False)
    provider_name = Column(String, nullable=True) # 追加: 提供者名
    game_start_date = Column(Date, nullable=True) # 追加: 指揮官のゲーム開始日
    play_server = Column(String, nullable=True)
    approval_status = Column(String, nullable=False, default="pending", server_default="pending")
    approval_token_hash = Column(String, nullable=True)
    approval_requested_at = Column(DateTime(timezone=True), nullable=True)
    approved_at = Column(DateTime(timezone=True), nullable=True)
    approved_by = Column(Integer, ForeignKey("app_users.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    championships = relationship("Championship", back_populates="creator")
    tournaments = relationship(
        "Tournament",
        back_populates="creator",
        foreign_keys="Tournament.created_by",
    )

class Character(Base):
    __tablename__ = "characters"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, index=True, nullable=False)
    weapon = Column(String, nullable=True)
    element = Column(String, nullable=True)
    burst_phase = Column(String, nullable=True) # "1", "2", "3", "A"
    manufacturer = Column(String, nullable=True)
    rarity = Column(String)  # SSR, SR, R
    class_type = Column(String, nullable=True) # "火力型", "支援型", "防御型"
    is_arena_relevant = Column(Boolean, nullable=False, default=False, server_default="false")
    is_template_available = Column(Boolean, default=False)
    template_filename = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class CharacterTemplateReview(Base):
    __tablename__ = "character_template_reviews"
    __table_args__ = (
        UniqueConstraint(
            "analysis_token", "round_number", "position", "matched_template_filename",
            name="uq_template_review_analysis_position_match",
        ),
        CheckConstraint(
            "status IN ('pending', 'kept', 'reassigned', 'disabled')",
            name="ck_template_review_status",
        ),
    )
    id = Column(Integer, primary_key=True)
    predicted_character_id = Column(Integer, ForeignKey("characters.id"), nullable=False)
    corrected_character_id = Column(Integer, ForeignKey("characters.id"), nullable=False)
    matched_template_filename = Column(String, nullable=False)
    corrected_template_filename = Column(String, nullable=True)
    similarity = Column(Float, nullable=True)
    tournament_id = Column(Integer, ForeignKey("tournaments.id"), nullable=False)
    player_id = Column(Integer, ForeignKey("players.id"), nullable=True)
    seed_number = Column(Integer, nullable=True)
    champion_slot = Column(SmallInteger, nullable=True)
    round_number = Column(SmallInteger, nullable=False)
    position = Column(SmallInteger, nullable=False)
    analysis_token = Column(String, nullable=False)
    match_method = Column(String, nullable=False)
    created_by = Column(Integer, ForeignKey("app_users.id"), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    status = Column(String, nullable=False, default="pending", server_default="pending")
    resolved_by = Column(Integer, ForeignKey("app_users.id"), nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)


class CharacterTemplateAudit(Base):
    __tablename__ = "character_template_audits"
    id = Column(Integer, primary_key=True)
    actor_id = Column(Integer, ForeignKey("app_users.id"), nullable=False)
    action = Column(String, nullable=False)
    source_character_id = Column(Integer, nullable=True)
    target_character_id = Column(Integer, nullable=True)
    source_filename = Column(String, nullable=True)
    target_filename = Column(String, nullable=True)
    sha256 = Column(String, nullable=True)
    review_id = Column(Integer, ForeignKey("character_template_reviews.id"), nullable=True)
    success = Column(Boolean, nullable=False, default=True, server_default="true")
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

class Championship(Base):
    __tablename__ = "championships"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    date = Column(Date, nullable=True) # 開催順管理とするため nullable に変更
    start_date = Column(Date, nullable=True)
    owner_name = Column(String, nullable=True)
    created_by = Column(Integer, ForeignKey("app_users.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    deck_registration_phases = Column(Boolean, nullable=True)
    is_champion_arena = Column(Boolean, nullable=True)
    arena_results_enabled = Column(Boolean, nullable=True)
    include_in_statistics = Column(Boolean, nullable=True)
    display_order = Column(Integer, nullable=True)
    debut_character_ids = Column(JSON, nullable=False, default=list, server_default="[]")

    creator = relationship("AppUser", back_populates="championships")
    tournaments = relationship("Tournament", back_populates="championship")

class ArenaResultLegacyLink(Base):
    """Explicit link for personal results when the analysis title must stay unchanged."""

    __tablename__ = "arena_result_legacy_links"

    tournament_id = Column(Integer, ForeignKey("tournaments.id", ondelete="CASCADE"), primary_key=True)
    championship_id = Column(Integer, ForeignKey("championships.id", ondelete="RESTRICT"), nullable=False, index=True)


class Tournament(Base):
    __tablename__ = "tournaments"
    __table_args__ = (
        CheckConstraint(
            "registration_scope IN ('full_64', 'champion_8')",
            name="ck_tournament_registration_scope",
        ),
    )
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    date = Column(Date, nullable=False)
    season = Column(String, nullable=True) # e.g. "β30", "β31"
    owner_name = Column(String, nullable=True) # データ提供者
    championship_id = Column(Integer, ForeignKey("championships.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    publication_status = Column(String, nullable=False, default="draft", server_default="draft")
    published_at = Column(DateTime(timezone=True), nullable=True)
    published_by = Column(Integer, ForeignKey("app_users.id"), nullable=True)
    registration_scope = Column(
        String,
        nullable=False,
        default="full_64",
        server_default="full_64",
    )
    provider_game_start_date = Column(Date, nullable=True)
    game_start_date = Column(Date, nullable=True)
    display_order = Column(Integer, nullable=True)
    legacy_is_champion_arena = Column("is_champion_arena", Boolean, nullable=False, default=False, server_default="false")
    legacy_has_match_data = Column("has_match_data", Boolean, nullable=False, default=True, server_default="true")
    legacy_deck_registration_phases = Column("deck_registration_phases", Boolean, nullable=False, default=False, server_default="false")
    
    # 追加: 登録ユーザーの関連付け
    created_by = Column(Integer, ForeignKey("app_users.id"), nullable=True)
    
    creator = relationship(
        "AppUser",
        back_populates="tournaments",
        foreign_keys=[created_by],
    )
    championship = relationship("Championship", back_populates="tournaments", lazy="joined")
    players = relationship("Player", back_populates="tournament")
    matches = relationship("Match", back_populates="tournament")

    @property
    def play_server(self):
        return self.creator.play_server if self.creator else None

    @property
    def championship_name(self):
        return self.championship.name if self.championship else None


    @hybrid_property
    def deck_registration_phases(self):
        # Legacy values are read only for unlinked/unresolved titles; never editable.
        title = self.championship
        value = getattr(title, "deck_registration_phases", None) if title is not None else None
        return value if value is not None else self.legacy_deck_registration_phases

    @deck_registration_phases.expression
    def deck_registration_phases(cls):
        title_value = select(Championship.deck_registration_phases).where(Championship.id == cls.championship_id).correlate_except(Championship).scalar_subquery()
        return func.coalesce(title_value, cls.legacy_deck_registration_phases)


    @hybrid_property
    def is_champion_arena(self):
        # Legacy values are read only for unlinked/unresolved titles; never editable.
        title = self.championship
        value = getattr(title, "is_champion_arena", None) if title is not None else None
        return value if value is not None else self.legacy_is_champion_arena

    @is_champion_arena.expression
    def is_champion_arena(cls):
        title_value = select(Championship.is_champion_arena).where(Championship.id == cls.championship_id).correlate_except(Championship).scalar_subquery()
        return func.coalesce(title_value, cls.legacy_is_champion_arena)


    @hybrid_property
    def has_match_data(self):
        # Legacy values are read only for unlinked/unresolved titles; never editable.
        title = self.championship
        value = getattr(title, "include_in_statistics", None) if title is not None else None
        return value if value is not None else self.legacy_has_match_data

    @has_match_data.expression
    def has_match_data(cls):
        title_value = select(Championship.include_in_statistics).where(Championship.id == cls.championship_id).correlate_except(Championship).scalar_subquery()
        return func.coalesce(title_value, cls.legacy_has_match_data)

class Player(Base):
    __tablename__ = "players"
    __table_args__ = (
        UniqueConstraint('tournament_id', 'seed_number', name='uq_player_tournament_seed'),
        UniqueConstraint('tournament_id', 'champion_slot', name='uq_player_tournament_champion_slot'),
        CheckConstraint(
            "champion_slot IS NULL OR (champion_slot >= 1 AND champion_slot <= 8)",
            name="ck_player_champion_slot_range",
        ),
    )
    id = Column(Integer, primary_key=True, index=True)
    tournament_id = Column(Integer, ForeignKey("tournaments.id"))
    seed_number = Column(Integer, nullable=True) # 1 to 64
    champion_slot = Column(SmallInteger, nullable=True)
    private_name = Column(String(50), nullable=True)
    name = Column(String, nullable=False)
    icon_url = Column(String, nullable=True) # 追加: プレイヤーアイコンのURL
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    tournament = relationship("Tournament", back_populates="players")
    deck_sets = relationship("DeckSet", back_populates="player")

class DeckSet(Base):
    __tablename__ = "deck_sets"
    id = Column(Integer, primary_key=True, index=True)
    player_id = Column(Integer, ForeignKey("players.id"))
    image_path = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    player = relationship("Player", back_populates="deck_sets")
    teams = relationship("DeckTeam", back_populates="deck_set", cascade="all, delete-orphan")

class DeckTeam(Base):
    __tablename__ = "deck_teams"
    id = Column(Integer, primary_key=True, index=True)
    deck_set_id = Column(Integer, ForeignKey("deck_sets.id"))
    team_number = Column(Integer, nullable=False) # 1 to 5
    
    char1_id = Column(Integer, ForeignKey("characters.id"), nullable=True)
    char2_id = Column(Integer, ForeignKey("characters.id"), nullable=True)
    char3_id = Column(Integer, ForeignKey("characters.id"), nullable=True)
    char4_id = Column(Integer, ForeignKey("characters.id"), nullable=True)
    char5_id = Column(Integer, ForeignKey("characters.id"), nullable=True)
    collection1 = Column(String, nullable=True)
    collection2 = Column(String, nullable=True)
    collection3 = Column(String, nullable=True)
    collection4 = Column(String, nullable=True)
    collection5 = Column(String, nullable=True)

    deck_set = relationship("DeckSet", back_populates="teams")

class Match(Base):
    __tablename__ = "matches"
    __table_args__ = (
        UniqueConstraint(
            'tournament_id', 'bracket_stage', 'bracket_slot',
            name='uq_match_tournament_bracket_slot',
        ),
        CheckConstraint(
            "bracket_stage IS NULL OR bracket_stage IN ('quarterfinal', 'semifinal', 'final')",
            name="ck_match_bracket_stage",
        ),
    )
    id = Column(Integer, primary_key=True, index=True)
    tournament_id = Column(Integer, ForeignKey("tournaments.id"))
    stage = Column(String, nullable=False) # "Best 64", "Final" etc.
    bracket_stage = Column(String, nullable=True)
    bracket_slot = Column(SmallInteger, nullable=True)
    attacker_id = Column(Integer, ForeignKey("players.id"))
    defender_id = Column(Integer, ForeignKey("players.id"))
    winner_id = Column(Integer, ForeignKey("players.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    tournament = relationship("Tournament", back_populates="matches")
    attacker = relationship("Player", foreign_keys=[attacker_id])
    defender = relationship("Player", foreign_keys=[defender_id])
    winner = relationship("Player", foreign_keys=[winner_id])
    round_results = relationship("RoundResult", back_populates="match", cascade="all, delete-orphan")

class RoundResult(Base):
    __tablename__ = "round_results"
    id = Column(Integer, primary_key=True, index=True)
    match_id = Column(Integer, ForeignKey("matches.id"))
    round_number = Column(Integer, nullable=False) # 1 to 5
    winner_id = Column(Integer, ForeignKey("players.id"), nullable=True)

    match = relationship("Match", back_populates="round_results")
    winner = relationship("Player", foreign_keys=[winner_id])

class TournamentSnapshot(Base):
    """大会単位の集計スナップショット（公開時に生成・非公開時に削除）"""
    __tablename__ = "tournament_snapshots"
    id             = Column(Integer, primary_key=True, index=True)
    tournament_id  = Column(Integer, ForeignKey("tournaments.id"), unique=True, nullable=False)
    computed_at    = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    team_usage     = Column(JSON, nullable=False, default=list)
    char_stats     = Column(JSON, nullable=False, default=list)
    matchups       = Column(JSON, nullable=False, default=list)
    total_players  = Column(Integer, nullable=True)
    total_matches  = Column(Integer, nullable=True)

    tournament = relationship("Tournament")



class ArenaDeckRegistration(Base):
    """Append-only phase revisions; legacy DeckSet rows remain initial registration."""
    __tablename__ = "arena_deck_registrations"
    id = Column(Integer, primary_key=True)
    tournament_id = Column(Integer, ForeignKey("tournaments.id"), nullable=False, index=True)
    player_id = Column(Integer, ForeignKey("players.id"), nullable=False, index=True)
    phase = Column(String(16), nullable=False)
    qualification = Column(String(64), nullable=False)
    teams = Column(JSON, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    __table_args__ = (CheckConstraint("phase IN ('initial', 'best8', 'final')", name="ck_arena_registration_phase"),)


class ArenaMatchRevision(Base):
    """Versioned results and deck snapshots, with same-phase full64 deck corrections."""
    __tablename__ = "arena_match_revisions"
    id = Column(Integer, primary_key=True)
    tournament_id = Column(Integer, ForeignKey("tournaments.id"), nullable=False, index=True)
    match_key = Column(String(32), nullable=False)
    phase = Column(String(16), nullable=False)
    upstream = Column(String(64), nullable=False)
    attacker_id = Column(Integer, ForeignKey("players.id"), nullable=False)
    defender_id = Column(Integer, ForeignKey("players.id"), nullable=False)
    winner_id = Column(Integer, ForeignKey("players.id"), nullable=False)
    attacker_registration_id = Column(Integer, ForeignKey("arena_deck_registrations.id"), nullable=True)
    defender_registration_id = Column(Integer, ForeignKey("arena_deck_registrations.id"), nullable=True)
    attacker_teams = Column(JSON, nullable=False)
    defender_teams = Column(JSON, nullable=False)
    rounds = Column(JSON, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    __table_args__ = (CheckConstraint("phase IN ('initial', 'best8', 'final')", name="ck_arena_match_phase"),)


class ArenaLegacyLeagueLinkBatch(Base):
    """One approved set of legacy result-to-deck links per tournament."""
    __tablename__ = "arena_legacy_league_link_batches"
    id = Column(Integer, ForeignKey("tournaments.id", ondelete="CASCADE"), primary_key=True)
    digest = Column(String(64), nullable=False)
    operator = Column(String(120), nullable=False)
    links = Column(JSON, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class Article(Base):
    __tablename__ = "articles"
    __table_args__ = (
        Index("ix_articles_public_listing", "published_kind", "published_championship_id", "published_at"),
    )

    id = Column(Uuid, primary_key=True)
    revision = Column(Integer, nullable=False)
    draft = Column(JSON, nullable=False)
    published = Column(JSON(none_as_null=True), nullable=True)
    published_kind = Column(String(20), nullable=True)
    published_championship_id = Column(Integer, ForeignKey("championships.id", ondelete="SET NULL"), nullable=True)
    published_at = Column(DateTime(timezone=True), nullable=True)
    published_updated_at = Column(DateTime(timezone=True), nullable=True)
    public_images = relationship("ArticlePublicImage", cascade="all, delete-orphan")


class ArticlePublicImage(Base):
    __tablename__ = "article_public_images"

    article_id = Column(Uuid, ForeignKey("articles.id", ondelete="CASCADE"), primary_key=True)
    image_id = Column(Uuid, primary_key=True, index=True)


class ArticleImageLifecycle(Base):
    __tablename__ = "article_image_lifecycle"

    id = Column(Uuid, primary_key=True)
    unreferenced_since = Column(DateTime(timezone=True), nullable=True, index=True)
