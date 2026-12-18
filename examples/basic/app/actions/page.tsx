import { failingAction } from './actions';

export default function Actions() {
    return (
        <form action={failingAction}>
            <button type="submit">Run failing action</button>
        </form>
    );
}
