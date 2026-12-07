from pydantic import BaseModel, ConfigDict, Field, field_validator
from typing import Annotated, List, Literal, Optional
from datetime import date as date_type, datetime

class CharacterBase(BaseModel):
    name: str
    weapon: Optional[str] = None
    element: Optional[str] = None
    burst_phase: Optional[str] = None
    manufacturer: Optional[str] = None
    rarity: Optional[str] = None
    class_type: Optional[str] = None
    is_arena_relevant: bool = False
    is_template_available: bool = False
    template_filename: Optional[str] = None
    icon_url: Optional[str] = None

class Character(CharacterBase):
    id: int
    created_at: datetime
    usage_count: Optional[int] = 0
    model_config = ConfigDict(from_attributes=True)

class ChampionshipBase(BaseModel):
    name: str
    date: Optional[date_type] = None
    start_date: Optional[date_type] = None
    owner_name: Optional[str] = None

class ChampionshipCreate(ChampionshipBase):
    display_order: Optional[int] = None
    deck_registration_phases: Optional[bool] = None
    is_champion_arena: Optional[bool] = None
    arena_results_enabled: Optional[bool] = None
    arena_result_legacy_tournament_ids: list[Annotated[int, Field(gt=0)]] = Field(default_factory=list, max_length=300)
    include_in_statistics: Optional[bool] = None
    settings_revision: Optional[str] = None
    apply_to_existing: bool = False
    debut_character_ids: list[Annotated[int, Field(gt=0)]] = Field(default_factory=list, max_length=300)
    model_config = ConfigDict(extra="forbid")

    @field_validator("deck_registration_phases", "is_champion_arena", "include_in_statistics")
    @classmethod
    def explicit_settings(cls, value):
        if value is None:
            raise ValueError("Select an explicit setting")
        return value

class ChampionshipResponse(ChampionshipBase):
    id: int
    created_at: datetime
    created_by: Optional[int] = None
    model_config = ConfigDict(from_attributes=True)

class ChampionshipAdminResponse(ChampionshipResponse):
    display_order: Optional[int] = None
    deck_registration_phases: Optional[bool] = None
    is_champion_arena: Optional[bool] = None
    arena_results_enabled: Optional[bool] = None
    arena_result_legacy_tournament_ids: list[int] = Field(default_factory=list)
    include_in_statistics: Optional[bool] = None
    configuration_conflicts: List[str] = Field(default_factory=list)
    inherited_settings: List[str] = Field(default_factory=list)
    linked_tournaments: List[dict] = Field(default_factory=list)
    settings_revision: str
    debut_character_ids: list[int] = Field(default_factory=list)

class ArenaResultEvent(BaseModel):
    id: str
    championship_id: Optional[int] = None
    tournament_id: Optional[int] = None
    legacy_tournament_ids: list[int] = Field(default_factory=list)
    source: Literal["championship", "legacy_tournament"] = "championship"
    title: str
    display_order: Optional[int] = None
    event_date: Optional[date_type] = None  # Event date, never provider's game start date.

class TournamentBase(BaseModel):
    name: str
    date: date_type
    season: Optional[str] = None
    owner_name: Optional[str] = None
    championship_id: Optional[int] = None
    registration_scope: Literal["full_64", "champion_8"] = "full_64"
    provider_game_start_date: Optional[date_type] = None
    game_start_date: Optional[date_type] = None
    display_order: Optional[int] = None
    deck_registration_phases: bool = False
    is_champion_arena: bool = False
    has_match_data: bool = True

class TournamentUpdate(TournamentBase):
    # A PUT may omit fields; omitted defaults must never overwrite stored values.
    name: Optional[str] = None
    date: Optional[date_type] = None
    model_config = ConfigDict(extra="forbid")

    @field_validator("name", "date", "registration_scope", "deck_registration_phases", "is_champion_arena", "has_match_data")
    @classmethod
    def nonnullable_updates(cls, value):
        if value is None:
            raise ValueError("This field cannot be null")
        return value

class Tournament(TournamentBase):
    @field_validator("deck_registration_phases", mode="before")
    @classmethod
    def legacy_null_phase_flag(cls, value):
        return False if value is None else value

    id: int
    created_at: datetime
    created_by: Optional[int] = None
    creator_email: Optional[str] = None
    publication_status: str = "draft"
    published_at: Optional[datetime] = None
    published_by: Optional[int] = None
    play_server: Optional[str] = None
    provider_game_start_date: Optional[date_type] = None
    championship_name: Optional[str] = None
    game_start_date: Optional[date_type] = None
    display_order: Optional[int] = None
    is_champion_arena: bool = False
    has_match_data: bool = True
    bulk_deck_reregistration_enabled: bool = False
    model_config = ConfigDict(from_attributes=True)

class ChampionArenaTournamentBase(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    game_start_date: Optional[date_type] = None
    display_order: Optional[int] = None
    is_champion_arena: bool = True
    has_match_data: bool = False
    deck_registration_phases: bool = False

class ChampionArenaTournament(ChampionArenaTournamentBase):
    id: int
    model_config = ConfigDict(from_attributes=True)

class PlayerBase(BaseModel):
    tournament_id: int
    name: str
    seed_number: Optional[int] = None
    champion_slot: Optional[int] = None

class Player(PlayerBase):
    id: int
    icon_url: Optional[str] = None  # プレイヤーアイコンURL
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)


class ChampionSlotUpsert(BaseModel):
    seed_number: Optional[int] = Field(default=None, ge=1, le=64)
    model_config = ConfigDict(extra="forbid")


class ChampionPlayerResponse(BaseModel):
    id: int
    tournament_id: int
    champion_slot: int
    seed_number: Optional[int] = None
    name: str
    icon_url: Optional[str] = None
    model_config = ConfigDict(from_attributes=True)


class ChampionPlayerIconResponse(BaseModel):
    player_id: int
    tournament_id: int
    champion_slot: int
    icon_url: Optional[str] = None


class ChampionSlotItem(BaseModel):
    champion_slot: int
    player: Optional[ChampionPlayerResponse] = None


class ChampionSlotsResponse(BaseModel):
    tournament_id: int
    registration_scope: Literal["champion_8"]
    slots: List[ChampionSlotItem]


class ChampionTeamCharacterInput(BaseModel):
    id: int
    collection_level: Optional[str] = None
    image_url: Optional[str] = None
    original_predicted_id: Optional[int] = None
    was_unrecognized: bool = False
    add_to_templates: bool = False
    template_source_url: Optional[str] = None
    template_source_data_url: Optional[str] = None
    matched_template_filename: Optional[str] = None
    similarity: Optional[float] = None
    match_method: Optional[str] = None
    analysis_token: Optional[str] = None
    round_number: Optional[int] = None
    position: Optional[int] = None
    model_config = ConfigDict(extra="forbid")


class ChampionTeamInput(BaseModel):
    team_number: int
    characters: List[ChampionTeamCharacterInput]
    model_config = ConfigDict(extra="forbid")


class ChampionTeamsUpsert(BaseModel):
    teams: List[ChampionTeamInput]
    model_config = ConfigDict(extra="forbid")


class ChampionTeamResponse(BaseModel):
    team_number: int
    character_ids: List[Optional[int]]
    collection_levels: List[Optional[str]]


class ChampionTeamsResponse(BaseModel):
    player_id: int
    tournament_id: int
    champion_slot: int
    deck_set_id: Optional[int] = None
    status: Literal["not_saved", "incomplete", "complete"]
    teams: List[ChampionTeamResponse]


class ChampionRoundResultInput(BaseModel):
    round_number: int
    winner_id: int
    model_config = ConfigDict(extra="forbid")


class ChampionMatchUpsert(BaseModel):
    phase_context: Optional[dict] = None
    winner_id: int
    round_results: List[ChampionRoundResultInput]
    model_config = ConfigDict(extra="forbid")


class ChampionBracketPlayer(BaseModel):
    id: int
    champion_slot: int
    seed_number: Optional[int] = None
    name: str
    icon_url: Optional[str] = None
    model_config = ConfigDict(from_attributes=True)


class ChampionRoundResultResponse(BaseModel):
    round_number: int
    winner_id: int


class ChampionBracketMatchResponse(BaseModel):
    phase_context: Optional[dict] = None
    bracket_stage: Literal["quarterfinal", "semifinal", "final"]
    bracket_slot: int
    name: str
    status: Literal["locked", "ready", "complete"]
    attacker: Optional[ChampionBracketPlayer] = None
    defender: Optional[ChampionBracketPlayer] = None
    match_id: Optional[int] = None
    winner: Optional[ChampionBracketPlayer] = None
    round_results: List[ChampionRoundResultResponse] = Field(default_factory=list)
    upstream: List[str] = Field(default_factory=list)


class ChampionBracketResponse(BaseModel):
    tournament_id: int
    matches: List[ChampionBracketMatchResponse]


class ChampionAnalyzedRoundResult(BaseModel):
    round_number: int
    winner_id: Optional[int] = None
    side: Optional[Literal["left", "right"]] = None
    unresolved: bool


class ChampionMatchAnalysisResponse(BaseModel):
    tournament_id: int
    bracket_stage: Literal["quarterfinal", "semifinal", "final"]
    bracket_slot: int
    attacker: ChampionBracketPlayer
    defender: ChampionBracketPlayer
    winner_id: Optional[int] = None
    round_results: List[ChampionAnalyzedRoundResult]
    complete: bool
    issues: List[str] = Field(default_factory=list)


class DeckTeamBase(BaseModel):
    team_number: int
    char1_id: Optional[int] = None
    char2_id: Optional[int] = None
    char3_id: Optional[int] = None
    char4_id: Optional[int] = None
    char5_id: Optional[int] = None
    collection1: Optional[str] = None
    collection2: Optional[str] = None
    collection3: Optional[str] = None
    collection4: Optional[str] = None
    collection5: Optional[str] = None

class DeckTeam(DeckTeamBase):
    id: int
    deck_set_id: int
    model_config = ConfigDict(from_attributes=True)

class DeckSetBase(BaseModel):
    player_id: int
    image_path: Optional[str] = None

class DeckSet(DeckSetBase):
    id: int
    created_at: datetime
    teams: List[DeckTeam] = []
    model_config = ConfigDict(from_attributes=True)

class RoundResultBase(BaseModel):
    round_number: int
    winner_id: Optional[int] = None

class RoundResult(RoundResultBase):
    id: int
    match_id: int
    model_config = ConfigDict(from_attributes=True)

class MatchBase(BaseModel):
    tournament_id: int
    stage: str
    attacker_id: int
    defender_id: int
    winner_id: Optional[int] = None
    bracket_stage: Optional[Literal["quarterfinal", "semifinal", "final"]] = None
    bracket_slot: Optional[int] = None

class Match(MatchBase):
    id: int
    created_at: datetime
    round_results: List[RoundResult] = []
    model_config = ConfigDict(from_attributes=True)

# 認証・ユーザー管理用のスキーマ追加
class UserBase(BaseModel):
    email: str

class UserCreate(UserBase):
    password: str
    invite_code: str
    provider_name: Optional[str] = None # 追加: 提供者名
    game_start_date: Optional[date_type] = None # 追加: 指揮官のゲーム開始日
    play_server: Optional[str] = None

class UserLogin(UserBase):
    password: str

class UserResponse(UserBase):
    id: int
    role: str
    is_banned: bool
    provider_name: Optional[str] = None # 追加
    game_start_date: Optional[date_type] = None # 追加
    play_server: Optional[str] = None
    created_at: datetime
    model_config = ConfigDict(from_attributes=True)

class Token(BaseModel):
    access_token: str
    token_type: str
    user: UserResponse

class TokenData(BaseModel):
    email: Optional[str] = None
    role: Optional[str] = None
