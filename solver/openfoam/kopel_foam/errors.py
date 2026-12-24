class JobError(Exception):
    """A failure the user can understand. `code` is stable; the web app keys on it."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


class Interrupted(Exception):
    """The machine is being taken back (spot) or the job was cancelled."""
