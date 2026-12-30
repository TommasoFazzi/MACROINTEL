"""Pydantic schemas for Storyline & Graph API responses."""
from datetime import date
from typing import Optional
from pydantic import BaseModel, Field


class StorylineNode(BaseModel):
    """A storyline node in the narrative graph."""
    id: int
    title: str
    summary: Optional[str] = None
    category: Optional[str] = None
    narrative_status: str  # emerging, active, stabilized
    momentum_score: float
    article_count: int
    key_entities: list[str] = []
    start_date: Optional[str] = None
    last_update: Optional[str] = None
    days_active: Optional[int] = None
    community_id: Optional[int] = None
    community_name: Optional[str] = None


class StorylineEdge(BaseModel):
    """An edge between two storylines."""
    source: int
    target: int
    weight: float
    relation_type: str = "relates_to"


class GraphStats(BaseModel):
    """Aggregate stats for the graph."""
    total_nodes: int
    total_edges: int
    avg_momentum: float
    communities_count: int = 0
    avg_edges_per_node: float = 0.0


class CommunityInfo(BaseModel):
    """Summary of a Louvain graph community."""
    community_id: int
    size: int
    label: str
    top_storylines: list["StorylineNode"] = []
    key_entities: list[str] = []
    avg_momentum: float = 0.0


class GraphNetwork(BaseModel):
    """Full graph network: nodes + links + stats."""
    nodes: list[StorylineNode]
    links: list[StorylineEdge]
    stats: GraphStats


class StorylineUpdate(BaseModel):
    """What one storyline gained on the last day the pipeline linked articles."""
    storyline_id: int
    new_articles: int
    is_new: bool  # no article was linked to it before that day
    article_ids: list[int]


class StorylineUpdates(BaseModel):
    """Articles linked to active storylines on the last UTC day with any link."""
    day: Optional[date] = None
    total_articles: int = 0  # distinct: one article can join several storylines
    storylines: list[StorylineUpdate] = []


class RelatedStoryline(BaseModel):
    """A related storyline reference."""
    id: int
    title: str
    weight: float
    relation_type: str


class LinkedArticle(BaseModel):
    """An article linked to a storyline."""
    id: int
    title: str
    source: Optional[str] = None
    published_date: Optional[str] = None
    link: Optional[str] = None
    bullet_points: list[str] = Field(default_factory=list, description="AI-generated bullet point summary")


class StorylineDetail(BaseModel):
    """Detailed storyline with relations and articles."""
    storyline: StorylineNode
    related_storylines: list[RelatedStoryline] = []
    recent_articles: list[LinkedArticle] = []
