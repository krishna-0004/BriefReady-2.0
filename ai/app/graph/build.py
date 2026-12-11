from langgraph.graph import END, StateGraph
from app.config import Settings
from app.graph.nodes.conflict_finder import conflict_finder_node
from app.graph.nodes.fill import make_fill_node
from app.graph.nodes.question_ranker import question_ranker_node
from app.graph.nodes.quote_guard import quote_guard_node
from app.graph.nodes.route import route_node
from app.graph.nodes.understand_plan import make_understand_plan_node
from app.graph.state import AnalyzeGraphState


def build_analyze_graph(settings: Settings, extractor=None):
    """Build and compile the single LangGraph requirement analysis pipeline."""
    builder = StateGraph(AnalyzeGraphState)

    builder.add_node("understand_plan", make_understand_plan_node(settings))
    builder.add_node("fill", make_fill_node(settings, extractor=extractor))
    builder.add_node("quote_guard", quote_guard_node)
    builder.add_node("conflict_finder", conflict_finder_node)
    builder.add_node("choose_and_write", question_ranker_node)
    builder.add_node("route", route_node)

    builder.set_entry_point("understand_plan")
    builder.add_edge("understand_plan", "fill")
    builder.add_edge("fill", "quote_guard")
    builder.add_edge("quote_guard", "conflict_finder")
    builder.add_edge("conflict_finder", "choose_and_write")
    builder.add_edge("choose_and_write", "route")
    builder.add_edge("route", END)

    return builder.compile()
