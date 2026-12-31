import { describeChoices } from "@/pickup/entry";
import { PlayerName } from "@/pickup/screens/player-name";
import { subheadingStyle } from "@/pickup/screens/styles";
import { hasSubs, type ComingPlayer } from "../answers";
import { takesAnswers, type Game } from "../games";

/** Who is coming to a game and who isn't, for everyone on the team. */
export function AnswerLists({ game }: { game: Game }) {
  const { coming, notComing, noAnswer, playerCount } = game;
  const list = (title: string, players: ComingPlayer[]) => (
    <section className="flex flex-col gap-2">
      <h2 className={subheadingStyle}>
        {title} ({players.length})
      </h2>
      {players.length === 0 ? (
        <p>Nobody yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {players.map((player, index) => (
            <li key={index}>
              <div className="flex flex-wrap items-baseline gap-x-4">
                <div className="min-w-0">
                  <PlayerName name={player.name} isBold />
                </div>
                {player.isYou && <span className="text-muted">You</span>}
              </div>
              <Choices player={player} showsSubs={hasSubs(playerCount)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  return (
    <>
      {list("Coming", coming)}
      {notComing.length > 0 && list("Not coming", notComing)}
      {noAnswer.length > 0 && list(takesAnswers(game) ? "No answer yet" : "No answer", noAnswer)}
    </>
  );
}

interface ChoicesProps {
  player: ComingPlayer;
  showsSubs: boolean;
}

/** What someone chose. The database only gives it to the captain. */
function Choices({ player, showsSubs }: ChoicesProps) {
  const { firstChoice, secondChoice = null, willingToSub } = player;
  if (!firstChoice) return null;
  return (
    <div className="text-muted">
      <p>{describeChoices({ firstChoice, secondChoice })}</p>
      {showsSubs && willingToSub && <p>Willing to be a sub</p>}
    </div>
  );
}
